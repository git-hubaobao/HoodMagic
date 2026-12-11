import { createPrimaryWorkflow, storyboardShotHandle, type WorkflowStoryboardSourceNode, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { coordinateCanvasConnectionAttempt, isCanvasConnectionValid, normalizeCanvasConnectionCandidate, rejectedCanvasConnectionFromRelease, type CanvasConnectionCandidate } from './canvasConnectionFeedback'
import { toFlowEdges, reconcileFlowEdges } from './workflowAdapter'

const fixture = () => {
  const source: WorkflowStoryboardSourceNode = { id: 'storyboard-source', type: 'storyboard_source', position: { x: 10, y: 20 }, data: { bookId: 'book-1', name: 'Book', rowScope: { kind: 'all' } } }
  const base = createPrimaryWorkflow('shared-input-test', '2026-10-17T00:00:00Z')
  const workflow: WorkflowDocument = { ...base, nodes: [...base.nodes, source,
    { id: 'prompt-2', type: 'prompt', position: { x: 20, y: 260 }, data: { label: 'Extra context', text: 'Second context' } },
    { id: 'image-extra', type: 'image_asset', position: { x: 20, y: 380 }, data: { assetId: 'extra-image', assetUrl: 'hoodmagic-media://asset/extra-image', name: 'Extra image', namespace: 'hoodmagic', status: 'Active' } },
  ], edges: [] }
  const candidate: CanvasConnectionCandidate = { source: source.id, sourceHandle: storyboardShotHandle('row-1'), target: 'video-1', targetHandle: 'context-in' }
  return { workflow, candidate }
}

describe('single visible video input with retained Storyboard semantics', () => {
  it('uses the same normalization for hover validity and commit, preserving domain shotInput and stable row binding', () => {
    const { workflow, candidate } = fixture()
    expect(normalizeCanvasConnectionCandidate(workflow, candidate).targetHandle).toBe('shotInput')
    expect(isCanvasConnectionValid(workflow, candidate)).toBe(true)
    let next = workflow
    const onError = vi.fn()
    expect(coordinateCanvasConnectionAttempt({ workflow, connection: candidate, language: 'en', onError, commit: value => { next = value } })).toBe('connected')
    expect(onError).not.toHaveBeenCalled()
    expect(next.edges[0]).toMatchObject({ targetHandle: 'shotInput', sourceHandle: storyboardShotHandle('row-1'), binding: { mode: 'storyboard_row', bookId: 'book-1', rowId: 'row-1' } })
    const projected = toFlowEdges(next.edges)
    expect(projected[0]?.targetHandle).toBe('context-in')
    expect(reconcileFlowEdges(projected, next.edges, new Set())).toBe(projected)
    for (const duplicate of [candidate, { ...candidate, sourceHandle: storyboardShotHandle('row-2') }]) {
      expect(isCanvasConnectionValid(next, duplicate)).toBe(false)
      const commit = vi.fn(), onDuplicateError = vi.fn()
      expect(coordinateCanvasConnectionAttempt({ workflow: next, connection: duplicate, language: 'en', onError: onDuplicateError, commit })).toBe('rejected')
      expect(commit).not.toHaveBeenCalled()
      expect(onDuplicateError).toHaveBeenCalledOnce()
    }
    expect(isCanvasConnectionValid(next, { source: 'prompt-1', sourceHandle: 'text', target: 'video-1', targetHandle: 'context-in' })).toBe(true)
  })
  it.each(['shot-first', 'materials-first'] as const)('commits additional text and image through the shared input with stable shot identity (%s)', order => {
    const { workflow, candidate } = fixture()
    let next = workflow
    let shot: WorkflowDocument['edges'][number] | undefined
    const onError = vi.fn()
    const connect = (connection: CanvasConnectionCandidate) => {
      const before = next
      expect(normalizeCanvasConnectionCandidate(next, connection)).toEqual(connection === candidate ? { ...candidate, targetHandle: 'shotInput' } : connection)
      expect(isCanvasConnectionValid(next, connection)).toBe(true)
      expect(coordinateCanvasConnectionAttempt({ workflow: next, connection, language: 'en', onError, commit: value => { next = value } })).toBe('connected')
      expect(next).not.toBe(before)
      if (shot) expect(next.edges.find(edge => edge.id === shot!.id)).toEqual(shot)
      if (connection === candidate) shot = structuredClone(next.edges.find(edge => edge.targetHandle === 'shotInput'))
    }
    const materials: CanvasConnectionCandidate[] = [
      { source: 'prompt-1', sourceHandle: 'reference-out', target: 'video-1', targetHandle: 'context-in' },
      { source: 'prompt-2', sourceHandle: 'reference-out', target: 'video-1', targetHandle: 'context-in' },
      { source: 'image-extra', sourceHandle: 'reference-out', target: 'video-1', targetHandle: 'context-in' },
    ]
    if (order === 'shot-first') connect(candidate)
    materials.forEach(connect)
    if (order === 'materials-first') connect(candidate)
    expect(onError).not.toHaveBeenCalled()
    expect(next.edges).toHaveLength(4)
    expect(next.edges.find(edge => edge.targetHandle === 'shotInput')).toEqual(shot)
    expect(shot).toMatchObject({ sourceNodeId: 'storyboard-source', sourceHandle: storyboardShotHandle('row-1'), targetNodeId: 'video-1', targetHandle: 'shotInput',
      binding: { mode: 'storyboard_row', sourceNodeId: 'storyboard-source', bookId: 'book-1', rowId: 'row-1', policy: 'follow_latest' } })
    expect(next.edges.filter(edge => edge.targetHandle === 'prompt')).toMatchObject([
      { sourceNodeId: 'prompt-1', sourceHandle: 'text', order: 0 },
      { sourceNodeId: 'prompt-2', sourceHandle: 'text', order: 1 },
    ])
    expect(next.edges.find(edge => edge.sourceNodeId === 'image-extra')).toMatchObject({ sourceHandle: 'image', targetHandle: 'referenceImages', binding: { mode: 'follow_active', sourceNodeId: 'image-extra' } })
    const target = next.nodes.find(node => node.id === 'video-1')
    expect(target?.data).toMatchObject({ generationMode: 'reference', storyboardInput: { source: { bookId: 'book-1', rowId: 'row-1' } } })
    const projected = toFlowEdges(next.edges)
    expect(projected.every(edge => edge.targetHandle === 'context-in')).toBe(true)
    expect(projected.find(edge => edge.id === shot?.id)?.sourceHandle).toBe(storyboardShotHandle('row-1'))
    expect(projected.filter(edge => edge.id !== shot?.id).every(edge => edge.sourceHandle === 'reference-out')).toBe(true)
    expect(reconcileFlowEdges(projected, next.edges, new Set())).toBe(projected)
    expect(workflow.edges).toEqual([])
  })
  it('keeps regular media mapping intact and never treats a forged shot handle on a regular node as a storyboard', () => {
    const { workflow, candidate } = fixture()
    const forged = { ...candidate, source: 'prompt-1' }
    expect(normalizeCanvasConnectionCandidate(workflow, forged)).toEqual(forged)
    expect(isCanvasConnectionValid(workflow, forged)).toBe(false)
    const commit = vi.fn(), onError = vi.fn()
    expect(coordinateCanvasConnectionAttempt({ workflow, connection: forged, language: 'en', onError, commit })).toBe('structurally-invalid')
    expect(commit).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledOnce()
    const regular = { source: 'prompt-1', sourceHandle: 'text', target: 'video-1', targetHandle: 'context-in' }
    expect(normalizeCanvasConnectionCandidate(workflow, regular)).toEqual(regular)
    expect(isCanvasConnectionValid(workflow, regular)).toBe(true)
  })
  it('normalizes a rejected reverse drag into the same forward candidate for useful feedback', () => {
    const { workflow, candidate } = fixture()
    const reverse = rejectedCanvasConnectionFromRelease({ isValid: false, fromHandle: { nodeId: candidate.target, id: 'context-in', type: 'target' }, toHandle: { nodeId: candidate.source, id: candidate.sourceHandle, type: 'source' } })
    expect(reverse).toEqual(candidate)
    expect(normalizeCanvasConnectionCandidate(workflow, reverse!)).toEqual({ ...candidate, targetHandle: 'shotInput' })
    expect(rejectedCanvasConnectionFromRelease({ isValid: true, fromHandle: { nodeId: candidate.target, id: 'context-in', type: 'target' }, toHandle: { nodeId: candidate.source, id: candidate.sourceHandle, type: 'source' } })).toBeUndefined()
  })
})
