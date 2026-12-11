import { describe, expect, it } from 'vitest'
import { createPrimaryWorkflow, sanitizeWorkflowArchiveDocument, validateWorkflowArchiveDocument, validateWorkflowDocument } from './workflow'
import { remapCompatibilityNode } from './workflowArchiveNode'
import { reduceCanvasOperations } from './canvasOperations'
const fixture = () => {
  const workflow = createPrimaryWorkflow('archive-test', '2026-10-10T00:00:00.000Z')
  return { ...workflow, nodes: [...workflow.nodes, { id: 'future-node', type: 'future-painter', version: 12, position: { x: 800, y: 400 },
    data: { label: 'Future painter', parameters: { obsoleteValue: -999, prompt: 'future-node is literal user text' }, nested: [{ choice: 'unrecognized' }] } }],
    edges: [...workflow.edges, { id: 'future-edge', sourceNodeId: 'future-node', sourceHandle: 'image', targetNodeId: 'missing-target', targetHandle: 'referenceImages', order: 4 }],
  }
}
describe('Canvas archival and execution boundaries', () => {
  it('preserves future payload, layout and disconnected edges through serialization, edits and identity remapping', () => {
    const raw = fixture()
    const archived = sanitizeWorkflowArchiveDocument(raw)!
    expect(validateWorkflowArchiveDocument(archived)).toEqual({ ok: true })
    expect(validateWorkflowDocument(archived).ok).toBe(false)
    const node = archived.nodes.find(node => node.type === 'compatibility')!
    if (node.type !== 'compatibility') throw Error('No compatibility node')
    expect(node.data.archive.payload.data).toEqual(raw.nodes[2]!.data)
    expect(node.data.archive.nodeVersion).toBe(12)
    expect(archived.edges).toEqual(raw.edges.slice(0, -1))
    expect(archived.archivedEdges).toEqual(raw.edges.slice(-1))
    expect(() => reduceCanvasOperations(archived, [{ type: 'connect_edges', edges: [{ ...raw.edges.at(-1)!, id: 'new-unsafe-edge' }] as any }])).toThrow('missing node')
    const moved = reduceCanvasOperations(archived, [{ type: 'move_nodes', positions: { 'future-node': { x: 850, y: 420 } } }]).workflow
    const reopened = sanitizeWorkflowArchiveDocument(JSON.parse(JSON.stringify(moved)))!
    const future = reopened.nodes.find(node => node.id === 'future-node')!
    expect(future.position).toEqual({ x: 850, y: 420 })
    if (future.type !== 'compatibility') throw Error('Lost archive')
    const mapped = remapCompatibilityNode(future, { nodes: { 'future-node': 'node-B' } })
    const again = remapCompatibilityNode(mapped, { nodes: { 'node-B': 'node-C' } })
    expect(again.data.archive.identityMap.nodes?.['future-node']).toBe('node-C')
    expect(again.data.archive.payload).toEqual(node.data.archive.payload)
  })
  it('archives obsolete known parameters without clearing the original values', () => {
    const raw = createPrimaryWorkflow('old-parameters')
    const video = raw.nodes.find(node => node.type === 'video_generation')!
    if (video.type !== 'video_generation') throw Error('No video')
    const previous = { ...video, data: { ...video.data, duration: -999, futureQuality: 'preserve-me' } }
    const result = sanitizeWorkflowArchiveDocument({ ...raw, nodes: [previous], edges: [] })!
    expect(result.nodes[0]).toMatchObject({ type: 'compatibility', data: { archive: { originalType: 'video_generation', payload: { data: previous.data } } } })
  })
  it('retains obsolete nested frame data without interpreting malformed slots as references', () => {
    const raw = createPrimaryWorkflow('old-nested-fields')
    const video = raw.nodes.find(node => node.type === 'video_generation')!
    const previous = { ...video, data: { ...video.data, frameInputs: { slots: [null, 'old-slot', { source: { kind: 'asset', assetId: 'old-material' } }] } } }
    const result = sanitizeWorkflowArchiveDocument({ ...raw, nodes: [previous], edges: [] })!
    expect(result.nodes[0]).toMatchObject({ type: 'compatibility', data: { archive: { payload: { data: previous.data }, attachments: [{ kind: 'material', id: 'old-material' }] } } })
  })
  it('retains strict file identity, geometry, size and credential boundaries', () => {
    const raw = fixture()
    expect(sanitizeWorkflowArchiveDocument({ ...raw, revision: -1 })).toBeUndefined()
    expect(sanitizeWorkflowArchiveDocument({ ...raw, nodes: [{ ...raw.nodes[2], position: { x: Infinity, y: 0 } }] })).toBeUndefined()
    for (const key of ['apiKey', 'API_KEY', 'Authorization', 'providerConfigurationV5']) expect(sanitizeWorkflowArchiveDocument({ ...raw, nodes: [{ ...raw.nodes[2], data: { [key]: 'forbidden-process-field' } }] })).toBeUndefined()
    expect(sanitizeWorkflowArchiveDocument({ ...raw, nodes: [{ ...raw.nodes[2], version: 'x'.repeat(129) }] })).toBeUndefined()
    expect(sanitizeWorkflowArchiveDocument({ ...raw, nodes: [raw.nodes[0], raw.nodes[0]] })).toBeUndefined()
  })
})
