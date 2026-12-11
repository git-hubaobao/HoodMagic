import { createCanvasPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { acknowledgedCanvasMediaEntry } from './canvasMediaWindowAcknowledgement'

describe('media window save identity barrier', () => {
  const base = createCanvasPrimaryWorkflow('window-identity', '2026-10-09T00:00:00.000Z')
  const saved: WorkflowDocument = { ...base, revision: 2, nodes: [{ id: 'permanent', type: 'image_asset', position: { x: 0, y: 0 }, data: { assetId: 'asset-A', assetUrl: 'hoodmagic-asset://asset-A', name: 'A', status: 'Active', namespace: 'hoodmagic' } }], appliedCanvasCommands: [{ commandId: 'save', graphRevision: 2, appliedAt: base.updatedAt, changedNodeIds: ['permanent'], changedEdgeIds: [], nodeIdentityAssignments: [{ draftNodeId: 'draft', permanentNodeId: 'permanent' }] }] }
  it('maps only graph identities from the acknowledged save and keeps the clicked original', () => {
    expect(acknowledgedCanvasMediaEntry({ nodeId: 'draft', source: { kind: 'asset', assetId: 'asset-A' }, target: { kind: 'existing', nodeId: 'draft' } }, base.revision, saved, saved)).toEqual({ nodeId: 'permanent', source: { kind: 'asset', assetId: 'asset-A' }, target: { kind: 'existing', nodeId: 'permanent' } })
  })
  it('rejects a deleted target instead of opening a stale session', () => {
    expect(() => acknowledgedCanvasMediaEntry({ nodeId: 'draft', source: { kind: 'asset', assetId: 'asset-A' } }, base.revision, saved, { ...saved, nodes: [] })).toThrow()
  })
})


