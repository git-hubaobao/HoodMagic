import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { CreativeCanvasSelectionReference } from '../../../../../shared/creative/contracts'
import { assertCanvasSelectionRevision, createCanvasTextRange, mapCanvasTextareaOffsets, mergeCanvasAssistantSelection, resolveAcknowledgedSelectionNode, sameCanvasSelectionIds, selectionScopeKey } from './canvasAssistantSelection'

const scope = { projectId: 'project', sessionId: 'session', workItemId: 'workItem' }
const workflow = (revision: number, nodeId: string) =>
  ({ id: 'workflow', revision, nodes: [{ id: nodeId }] }) as unknown as WorkflowDocument
const reference: CreativeCanvasSelectionReference = {
  ...scope,
  kind: 'canvas_selection',
  schemaVersion: 1,
  id: 'canonical',
  workflowId: 'workflow',
  nodeId: 'persisted',
  sourceGraphRevision: 3,
  target: { type: 'node' },
}

describe('Canvas assistant selection scope', () => {
  it('commits the batch as a single draft operation, deduplicates, and rejects mismatched identity without a partial result', () => {
    const second = { ...reference, id: 'other-issued-id', nodeId: 'other' }
    expect(mergeCanvasAssistantSelection([reference], [second, reference], scope)).toEqual({
      state: 'merged', references: [reference, second],
    })
    for (const stale of [
      { ...second, sessionId: 'different' },
      { ...second, workItemId: 'different' },
      { ...second, workflowId: 'different' },
      { ...second, sourceGraphRevision: 4 },
    ]) expect(mergeCanvasAssistantSelection([], [reference, stale], scope)).toEqual({ state: 'invalid' })
    expect(mergeCanvasAssistantSelection(Array.from({ length: 50 }, (_, i) => ({ ...reference, id: String(i) })), [second], scope))
      .toEqual({ state: 'limit' })
  })
  it('compares the exact selection rather than fallback primary ID or count', () => {
    expect(sameCanvasSelectionIds(['a', 'b'], ['b', 'a'])).toBe(true)
    expect(sameCanvasSelectionIds(['a', 'b'], ['a', 'c'])).toBe(false)
    expect(sameCanvasSelectionIds(['a', 'b'], ['a', 'a'])).toBe(false)
    expect(sameCanvasSelectionIds(['a', 'a'], ['a', 'b'])).toBe(false)
  })
  it('only resolves a node that appears in the acknowledged graph, using permanent ID mappings', () => {
    const acknowledged = workflow(3, 'persisted')
    expect(resolveAcknowledgedSelectionNode(acknowledged, 'draft', [])).toBeUndefined()
    expect(resolveAcknowledgedSelectionNode(acknowledged, 'draft', [
      { draftNodeId: 'draft', permanentNodeId: 'persisted' },
    ])?.id).toBe('persisted')
  })
  it('rejects a stale revision rather than silently rebinding', () => {
    expect(() => assertCanvasSelectionRevision(reference, scope, workflow(3, 'persisted'))).not.toThrow()
    expect(() => assertCanvasSelectionRevision(reference, scope, workflow(4, 'persisted'))).toThrow('canvas_selection_changed')
    expect(() => assertCanvasSelectionRevision(reference, scope, workflow(3, 'other'))).toThrow('canvas_selection_changed')
  })
  it('checks UTF-16 selection boundaries and hashes the complete saved field byte-for-byte', async () => {
    const text = 'a😀\r\nb'
    const expected = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
      byte => byte.toString(16).padStart(2, '0')).join('')
    expect(await createCanvasTextRange(text, 1, 3)).toEqual({
      type: 'text_range', field: 'documentText', start: 1, end: 3, fieldHash: expected,
    })
    expect(await createCanvasTextRange(text, 2, 3)).toBeUndefined()
    expect(await createCanvasTextRange(text, 1, 2)).toBeUndefined()
    expect(await createCanvasTextRange(text, 0, 0)).toBeUndefined()
    expect(await createCanvasTextRange(text, 0, text.length + 1)).toBeUndefined()
  })
  it('maps textarea LF offsets without altering a saved CRLF document', () => {
    expect(mapCanvasTextareaOffsets('a\r\nb', 'a\nb', 1, 2)).toEqual([1, 3])
    expect(mapCanvasTextareaOffsets('a\r\nb', 'a\nb', 2, 3)).toEqual([3, 4])
    expect(mapCanvasTextareaOffsets('a\r\nb', 'changed', 1, 2)).toBeUndefined()
  })
  it('does not let another session or work item use this selection', () => {
    for (const next of [{ ...scope, sessionId: 'second' }, { ...scope, workItemId: 'other' }, { ...scope, projectId: 'other' }]) {
      expect(selectionScopeKey(scope, 'workflow')).not.toBe(selectionScopeKey(next, 'workflow'))
      expect(() => assertCanvasSelectionRevision(reference, next, workflow(3, 'persisted'))).toThrow('canvas_selection_changed')
    }
  })
})
