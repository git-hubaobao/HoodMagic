import { describe, expect, it } from 'vitest'

import { createPrimaryWorkflow, sanitizeWorkflowDocument } from './workflow'

describe('workflow edge binding migration', () => {
  it('round-trips an exact asset version independently of current source selection', () => {
    const workflow = createPrimaryWorkflow('asset-edge')
    const edge = workflow.edges[0]!
    edge.binding = { mode: 'asset', sourceNodeId: edge.sourceNodeId, assetId: 'old-asset' }
    expect(sanitizeWorkflowDocument(JSON.parse(JSON.stringify(workflow)))?.edges[0]?.binding).toEqual(edge.binding)
  })
  it('migrates a legacy edge to follow_active without changing its endpoints', () => {
    const legacy = createPrimaryWorkflow('legacy-edge', '2026-07-28T00:00:00.000Z')
    const edge = legacy.edges[0]
    expect(edge).toBeDefined()
    const sanitized = sanitizeWorkflowDocument(legacy)
    expect(sanitized?.edges[0]).toMatchObject({
      id: edge?.id,
      sourceNodeId: edge?.sourceNodeId,
      targetNodeId: edge?.targetNodeId,
      binding: { mode: 'follow_active', sourceNodeId: edge?.sourceNodeId },
    })
  })

  it('preserves an explicit pinned artifact identity', () => {
    const workflow = createPrimaryWorkflow('pinned-edge', '2026-07-28T00:00:00.000Z')
    const edge = workflow.edges[0]
    expect(edge).toBeDefined()
    if (!edge) throw new Error('primary workflow must have one edge')
    workflow.edges[0] = {
      ...edge,
      binding: {
        mode: 'pinned',
        sourceNodeId: edge.sourceNodeId,
        runId: 'run-1',
        artifactId: 'artifact-1',
        contentIdentity: 'sha256:artifact-1',
      },
    }
    expect(sanitizeWorkflowDocument(workflow)?.edges[0]?.binding).toEqual({
      mode: 'pinned',
      sourceNodeId: edge.sourceNodeId,
      runId: 'run-1',
      artifactId: 'artifact-1',
      contentIdentity: 'sha256:artifact-1',
    })
  })

  it('rejects a binding whose source identity differs from its edge', () => {
    const workflow = createPrimaryWorkflow('invalid-edge', '2026-07-28T00:00:00.000Z')
    const edge = workflow.edges[0]
    expect(edge).toBeDefined()
    if (!edge) throw new Error('primary workflow must have one edge')
    workflow.edges[0] = {
      ...edge,
      binding: { mode: 'follow_active', sourceNodeId: 'another-node' },
    }
    expect(sanitizeWorkflowDocument(workflow)).toBeUndefined()
  })
})
