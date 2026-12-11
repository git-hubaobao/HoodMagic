import { describe, expect, it } from 'vitest'
import { type CanvasOperation, invertCanvasOperations, rebaseCanvasOperations, reduceCanvasOperations } from './canvasOperations'
import { createPrimaryWorkflow } from './workflow'
import type { WorkflowDocument } from './shared/types/workflow'

const pinned = { snapshotId: 'snapshot-A', outputId: 'output-A', mode: 'pinned' as const }
const fixture = (): WorkflowDocument => ({ ...createPrimaryWorkflow('imported-document'), nodes: [{ id: 'text-A', type: 'text_generation', position: { x: 10, y: 20 }, importedSelection: pinned, data: { label: 'Document', prompt: 'Keep the original instruction', generationPrompt: 'Keep the original instruction', documentText: 'Editable underlying B', providerId: 'local-provider', model: 'configured-model', temperature: 0.5, maxTokens: 1024 } }], edges: [] })

describe('editing a historical text original as a new document', () => {
  it('detaches only the node selection and preserves instructions, model parameters and the source document', () => {
    const before = fixture()
    const result = reduceCanvasOperations(before, [{ type: 'edit_text_document', nodeId: 'text-A', documentText: 'Edited historical A', importedSelection: pinned }]).workflow
    expect(result.nodes[0]).not.toHaveProperty('importedSelection')
    expect(result.nodes[0]!.data).toMatchObject({ prompt: 'Keep the original instruction', generationPrompt: 'Keep the original instruction', documentText: 'Edited historical A', model: 'configured-model', temperature: 0.5 })
    expect(before.nodes[0]).toMatchObject({ importedSelection: pinned, data: { documentText: 'Editable underlying B' } })
  })
  it('undo restores the exact previous document and historical pin while redo creates an editable copy again', () => {
    const before = fixture(), command: CanvasOperation = { type: 'edit_text_document', nodeId: 'text-A', documentText: 'Edited A' }
    const result = reduceCanvasOperations(before, [command]).workflow
    const undo = invertCanvasOperations(before, [command])
    expect(reduceCanvasOperations(result, undo).workflow).toEqual(before)
    expect(reduceCanvasOperations(before, [command]).workflow).toEqual(result)
  })
  it.each([{ ...pinned, outputId: 'output-B' }, { ...pinned, mode: 'fallback' as const }, null])('rejects stale captured historical choice %j before changing the document', (selection) => {
    const before = fixture()
    expect(() => reduceCanvasOperations(before, [{ type: 'edit_text_document', nodeId: 'text-A', documentText: 'Must not be applied', importedSelection: selection }])).toThrow('selection changed')
    expect(before.nodes[0]).toMatchObject({ importedSelection: pinned, data: { documentText: 'Editable underlying B' } })
  })
  it('permits an explicit no-selection guard only when no historical output is selected', () => {
    const before = fixture(), node = before.nodes[0]!
    if (node.type !== 'text_generation') throw new Error('Fixture node missing.')
    delete node.importedSelection
    expect(reduceCanvasOperations(before, [{ type: 'edit_text_document', nodeId: 'text-A', documentText: 'Local edit', importedSelection: null }]).workflow.nodes[0]?.data).toMatchObject({ documentText: 'Local edit' })
  })
  it('drops historical compare-and-swap from a freshly rebased history intent', () => {
    const before = fixture(), operation: CanvasOperation = { type: 'edit_text_document', nodeId: 'text-A', documentText: 'Edited A', importedSelection: pinned }
    const after = reduceCanvasOperations(before, [operation]).workflow
    expect(rebaseCanvasOperations(before, after, [operation])).toEqual([{ type: 'edit_text_document', nodeId: 'text-A', documentText: 'Edited A' }])
  })
})
