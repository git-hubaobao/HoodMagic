import { describe, expect, it } from 'vitest'
import { sanitizeWorkflowEdge } from './workflowEdge'
import { resolveWorkflowImageRole } from './workflowVideoGenerationMode'

describe('persisted target frame roles', () => {
  const edge = { id: 'e', sourceNodeId: 's', sourceHandle: 'image', targetNodeId: 't', targetHandle: 'referenceImages', order: 0 }
  it('retains explicit tail at order zero through sanitization and legacy compilation', () => {
    const saved = sanitizeWorkflowEdge({ ...edge, inputRole: 'last_frame' })
    expect(saved?.inputRole).toBe('last_frame')
    expect(resolveWorkflowImageRole('first_last_frame', saved!.order, saved!.inputRole)).toBe('last_frame')
    expect(sanitizeWorkflowEdge(saved)).toEqual(saved)
  })
  it('keeps legacy order fallback and rejects misuse on another media port', () => {
    expect(resolveWorkflowImageRole('first_last_frame', 0)).toBe('first_frame')
    expect(resolveWorkflowImageRole('first_last_frame', 1)).toBe('last_frame')
    expect(sanitizeWorkflowEdge({ ...edge, inputRole: 'last_frame', sourceHandle: 'video' })).toBeUndefined()
    expect(sanitizeWorkflowEdge({ ...edge, inputRole: 'reference_image' })).toBeUndefined()
  })
})
