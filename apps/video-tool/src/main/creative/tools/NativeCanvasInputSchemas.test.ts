import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { CreativeBusinessTools } from './CreativeBusinessTools'
import { assertCreativeCanvasNodeData, creativeCanvasOperationsSchema } from './CreativeCanvasToolContract'
import { createNativeCanvasNodes } from './NativeCanvasCreation'
import { nativeCanvasTestCatalog } from './NativeCanvasTestFixtures'
import { nativeCanvasInputSchemaData } from './NativeCanvasInputSchemaData'
import { validateNativeCanvasOperations } from './NativeCanvasInputSchemas'

describe('complete generated native Canvas input contract', () => {
  it('reproduces every native operation and node-data contract with complete typed definitions', async () => {
    await promisify(execFile)(process.execPath, [path.resolve('../../scripts/generate-native-output-schemas.mjs'), '--check'], { windowsHide: true })
    const data = nativeCanvasInputSchemaData as { definitions: Record<string, Record<string, unknown>> }
    for (const definition of Object.values(data.definitions)) {
      if (definition.type === 'object') { expect(definition).toHaveProperty('properties'); expect(definition.additionalProperties).not.toBe(true) }
    }
    const serialized = JSON.stringify(creativeCanvasOperationsSchema)
    expect(Buffer.byteLength(serialized)).toBeLessThan(100_000)
    expect(serialized).toContain('image_editor'); expect(serialized).toContain('imageEditorSource'); expect(serialized).toContain('invocationInputs')
    expect(serialized).toContain('importedSelection'); expect(serialized).toContain('materialOrigin'); expect(serialized).toContain('follow_active')
    expect(serialized).not.toContain('"localFilePath"')
    // Operation literals can be inline rather than standalone definitions.
    expect(serialized).toContain('edit_text_document'); expect(serialized).toContain('replace_archived_edges')
  })
  it('accepts real shared native defaults and all semantic operation families as structured objects', () => {
    const nodes = createNativeCanvasNodes(nativeCanvasTestCatalog, ['text', 'image', 'video', 'audio', 'prompt', 'image_slot'].map(kind => ({ kind, key: kind, position: { x: 0, y: 0 }, ...(kind === 'prompt' ? { text: 'Actual prompt' } : {}) })) as Parameters<typeof createNativeCanvasNodes>[1])
    const edge = { id: 'e', sourceNodeId: 'prompt', sourceHandle: 'text', targetNodeId: 'image', targetHandle: 'prompt', order: 0 }
    const operations = [
      { type: 'add_nodes', nodes }, { type: 'restore_nodes', nodes }, { type: 'replace_nodes', nodes },
      { type: 'remove_nodes', nodeIds: ['n'] }, { type: 'move_nodes', positions: { n: { x: 0, y: 1 } } },
      { type: 'connect_edges', edges: [edge] }, { type: 'replace_edges', edges: [edge] }, { type: 'replace_archived_edges', edges: [edge] }, { type: 'disconnect_edges', edgeIds: ['e'] },
      { type: 'replace_groups', groups: [{ id: 'g', name: 'Group' }] }, { type: 'edit_text_document', nodeId: 'text', documentText: 'Human editable', importedSelection: null },
    ]
    expect(() => assertCreativeCanvasNodeData(operations)).not.toThrow()
  })
  it('publishes both typed symbolic track edges and rejects cross-wiring and concrete bindings', () => {
    const picture = { id: 'picture-edge', sourceNodeId: 'split', sourceHandle: 'silentVideo', targetNodeId: 'timeline', targetHandle: 'sequencePicture', order: 0 }
    const audio = { ...picture, id: 'audio-edge', sourceHandle: 'separatedAudio', targetHandle: 'sequenceAudio' }
    expect(() => assertCreativeCanvasNodeData([{ type: 'connect_edges', edges: [picture, audio] }])).not.toThrow()
    for (const edge of [
      { ...picture, targetHandle: 'sequenceAudio' },
      { ...picture, sourceHandle: 'video' },
      { ...audio, order: 1 },
      { ...picture, binding: { mode: 'asset', sourceNodeId: 'split', assetId: 'foreign-original' } },
      { ...audio, localFilePath: 'C:/example/audio.wav' },
    ]) expect(() => validateNativeCanvasOperations([{ type: 'replace_edges', edges: [edge] }])).toThrow()
  })
  it('allows only empty track shells in new timeline nodes, not forged sources or replacement', () => {
    const node = { id: 'timeline', type: 'edit_sequence', position: { x: 0, y: 0 }, data: { name: 'Two AV tracks',
      sequence: { id: 'sequence', revision: 1, tracks: [{ id: 'picture', kind: 'video', clips: [] }, { id: 'audio', kind: 'audio', clips: [] }] } } }
    expect(() => assertCreativeCanvasNodeData([{ type: 'add_nodes', nodes: [node] }])).not.toThrow()
    for (const type of ['restore_nodes', 'replace_nodes']) {
      expect(() => assertCreativeCanvasNodeData([{ type, nodes: [node] }])).toThrow()
    }
    const source = { nodeId: 'video', assetId: 'asset', contentHash: 'a'.repeat(64), durationMs: 1000 }
    const forged = { ...node, data: { ...node.data, sequence: { ...node.data.sequence, tracks: [{ id: 'picture', kind: 'video',
      clips: [{ id: 'clip', source, startMs: 0, inMs: 0, outMs: 1000, muted: false }] }] } } }
    expect(() => assertCreativeCanvasNodeData([{ type: 'add_nodes', nodes: [forged] }])).toThrow(expect.objectContaining({
      path: '$.operations[0].nodes[0].data.sequence.tracks[0].clips', effect: 'none',
    }))
  })
  it('rejects missing, wrong and private nested fields with the exact native path', () => {
    const node = { id: 'prompt', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Prompt', text: 'Actual text' } }
    const bad = (value: unknown, field: string) => expect(() => validateNativeCanvasOperations(value)).toThrow(expect.objectContaining({ path: field, effect: 'none', category: 'parameter' }))
    bad([{ type: 'add_nodes', nodes: [{ ...node, data: { label: 'Prompt', text: 5 } }] }], '$.operations[0].nodes[0].data.text')
    bad([{ type: 'add_nodes', nodes: [{ ...node, data: { label: 'Prompt' } }] }], '$.operations[0].nodes[0].data.text')
    bad([{ type: 'add_nodes', nodes: [{ ...node, data: { ...node.data, localFilePath: 'C:/private' } }] }], '$.operations[0].nodes[0].data.localFilePath')
    bad([{ type: 'connect_edges', edges: [{ id: 'edge', sourceNodeId: 'prompt', sourceHandle: 'text', targetNodeId: 'image', targetHandle: 'prompt', order: 0, binding: { mode: 'follow_active', sourceNodeId: 'prompt', secret: true } }] }], '$.operations[0].edges[0].binding.secret')
    bad(['{"type":"add_nodes"}'], '$.operations[0]')
    bad([], '$.operations')
  })
  it('refuses a malformed nested operation before opening the operation journal or calling a native service', async () => {
    const apply = vi.fn(), journal = vi.fn(), authorize = vi.fn()
    const tools = new CreativeBusinessTools({ ports: { applyCanvasCommand: apply }, journal: { run: journal }, authorize })
    await expect(tools.execute('canvas_apply', { workflowId: 'workflow', expectedGraphRevision: 0, operations: [{ type: 'add_nodes', nodes: [{ id: 'prompt', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Invalid', text: 42 } }] }] }, { operationId: 'bad-canvas', projectId: 'project', sessionId: 'session' })).rejects.toMatchObject({ outcome: 'not_executed' })
    expect(apply).not.toHaveBeenCalled(); expect(journal).not.toHaveBeenCalled(); expect(authorize).not.toHaveBeenCalled()
  })
})
