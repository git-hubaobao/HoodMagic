import { describe, expect, it } from 'vitest'
import type { WorkflowEdge } from '@hoodmagic/video-core'
import { executableWorkflowEdgeBinding } from './executableWorkflowEdgeBinding'

const edge: WorkflowEdge = { id: 'edge-A', sourceNodeId: 'node-A', targetNodeId: 'node-B', sourceHandle: 'image', targetHandle: 'referenceImages', order: 0 }
describe('generation-run binding boundary', () => {
  it('preserves ordinary active and pinned bindings without inventing identities', () => {
    expect(executableWorkflowEdgeBinding(edge)).toEqual({ mode: 'follow_active', sourceNodeId: 'node-A' })
    const binding = { mode: 'pinned' as const, sourceNodeId: 'node-A', runId: 'run-A', artifactId: 'artifact-A', outputRole: 'mask' }
    expect(executableWorkflowEdgeBinding({ ...edge, binding })).toBe(binding)
  })
  it('requires imported content resolution instead of coercing a snapshot into a run', () => {
    expect(() => executableWorkflowEdgeBinding({ ...edge, binding: { mode: 'imported', sourceNodeId: 'node-A', snapshotId: 'snapshot-A', outputId: 'output-A' } })).toThrow('imported original')
  })
})
