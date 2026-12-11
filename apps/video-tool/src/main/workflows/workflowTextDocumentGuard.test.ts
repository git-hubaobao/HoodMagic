import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { initializeWorkflowTextDocumentGuards, preserveMainTextDocumentGuards, textDocumentGuardConflict } from './workflowTextDocumentGuard'

const fixture = () => initializeWorkflowTextDocumentGuards({ ...createPrimaryWorkflow('text-guard'), nodes: [{
  id: 'text', type: 'text_generation' as const, position: { x: 0, y: 0 }, data: {
    label: 'Text', prompt: '', documentText: 'Original', providerId: 'fixture', model: 'fixture', maxTokens: 64, temperature: 0.4,
  },
}], edges: [] })

describe('Main text document semantic guard', () => {
  it('gives legacy nodes a stable identity and ignores a forged version on an unrelated layout save', () => {
    const current = fixture(), node = current.nodes[0]!
    if (node.type !== 'text_generation') throw new Error('Fixture type')
    const again = initializeWorkflowTextDocumentGuards(current)
    expect(again).toBe(current)
    const moved = preserveMainTextDocumentGuards(current, { ...current, nodes: [{ ...node, position: { x: 55, y: 90 }, data: { ...node.data, documentGuard: { instanceId: 'forged', bodyRevision: 999 } } }] })
    expect(moved.nodes[0]).toMatchObject({ position: { x: 55, y: 90 }, data: { documentGuard: node.data.documentGuard } })
  })

  it('detects body changes hidden by a replace_nodes edit-and-restore batch', () => {
    const current = fixture(), node = current.nodes[0]!
    if (node.type !== 'text_generation') throw new Error('Fixture type')
    const next = preserveMainTextDocumentGuards(current, current, [
      { type: 'replace_nodes', nodes: [{ ...node, data: { ...node.data, documentText: 'Temporary' } }] },
      { type: 'replace_nodes', nodes: [node] },
    ])
    expect(next.nodes[0]).toMatchObject({ data: { documentText: 'Original', documentGuard: { instanceId: node.data.documentGuard!.instanceId, bodyRevision: 1 } } })
  })

  it('creates a fresh instance for a same-ID restore even in one delete-and-restore batch', () => {
    const current = fixture(), node = current.nodes[0]!
    if (node.type !== 'text_generation') throw new Error('Fixture type')
    const next = preserveMainTextDocumentGuards(current, current, [{ type: 'remove_nodes', nodeIds: ['text'] }, { type: 'restore_nodes', nodes: [node] }])
    const restored = next.nodes[0]!
    expect(restored).toMatchObject({ data: { documentText: 'Original', documentGuard: { bodyRevision: 0 } } })
    expect(restored.type === 'text_generation' && restored.data.documentGuard?.instanceId).not.toBe(node.data.documentGuard!.instanceId)
    expect(textDocumentGuardConflict(next, 'text', { expectedWorkflowRevision: current.revision, expectedDocumentTextIdentity: '', expectedInstanceId: node.data.documentGuard!.instanceId, expectedBodyRevision: 0 })).toBe('target_deleted')
  })
})
