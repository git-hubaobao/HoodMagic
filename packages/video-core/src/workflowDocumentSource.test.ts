import { describe, expect, it, vi } from 'vitest'
import {
  canReplaceWorkflowNodeMaterial,
  clearWorkflowNodeRunSelectionForClone,
  compileCanvasGraphGenerationInput,
  createCanvasPrimaryWorkflow,
  createPrimaryWorkflow,
  invertCanvasOperations,
  rebaseCanvasOperations,
  reduceCanvasOperations,
  remapCanvasWorkflowNodeIdentities,
  resolveCanvasInputBinding,
  sanitizeWorkflowArchiveDocument,
  sanitizeWorkflowDocument,
  sanitizeWorkflowNodeValue,
  validateWorkflowConnection,
  validateWorkflowDocument,
  type CanvasOperation,
  type WorkflowAnimationSourceNode,
  type WorkflowPhotoEditorSourceNode,
  type WorkflowDirectorSceneNode,
  type WorkflowEdge,
} from './index'

const scene: WorkflowDirectorSceneNode = {
  id: 'scene', type: 'director_scene', position: { x: 20, y: 20 },
  data: { documentId: 'scene', label: '导演场景', sourceRevision: 1 },
}
const animation: WorkflowAnimationSourceNode = {
  id: 'animation', type: 'animation_source', position: { x: 560, y: 20 },
  data: { documentId: 'animation:demo.2', label: '动画原件', sourceRevision: 7 },
}

it('persists native grouped document sources and keeps original IDs independent of Canvas layout and identity assignment', () => {
  const empty = createCanvasPrimaryWorkflow('synthetic-board')
  const add: CanvasOperation[] = [
    { type: 'add_nodes', nodes: [scene, animation].map(node => ({ ...node, groupId: 'group' })) },
    { type: 'replace_groups', groups: [{ id: 'group', name: '原件' }] },
    { type: 'move_nodes', positions: { scene: { x: -100, y: 80 }, animation: { x: 460, y: 80 } } },
  ]
  const added = reduceCanvasOperations(empty, add).workflow
  expect(validateWorkflowDocument(added)).toEqual({ ok: true })
  expect(reduceCanvasOperations(empty, rebaseCanvasOperations(empty, added, add)).workflow).toEqual(added)
  const remapped = remapCanvasWorkflowNodeIdentities(added, [
    { draftNodeId: scene.id, permanentNodeId: 'node-1' }, { draftNodeId: animation.id, permanentNodeId: 'node-2' },
  ])
  expect(remapped.nodes).toMatchObject([
    { id: 'node-1', position: { x: -100, y: 80 }, data: scene.data },
    { id: 'node-2', position: { x: 460, y: 80 }, data: animation.data },
  ])
  const json = JSON.parse(JSON.stringify(remapped))
  expect(sanitizeWorkflowDocument(json)).toEqual(remapped)
  expect(sanitizeWorkflowArchiveDocument(json)).toEqual(remapped)
  const remove: CanvasOperation[] = [{ type: 'remove_nodes', nodeIds: ['node-1', 'node-2'] }]
  const removed = reduceCanvasOperations(remapped, remove).workflow
  const undo = invertCanvasOperations(remapped, remove)
  expect(reduceCanvasOperations(removed, undo).workflow).toEqual(remapped)
  expect(reduceCanvasOperations(added, invertCanvasOperations(empty, add)).workflow.nodes).toEqual([])
})

const photo: WorkflowPhotoEditorSourceNode = {
  id: 'photo', type: 'photocraft_source', position: { x: 240, y: 60 },
  data: { documentId: 'photo-1', label: '分层封面', sourceRevision: 2 },
}

describe.each([scene, animation, photo])('$type', node => {
  const workflow = reduceCanvasOperations(createPrimaryWorkflow('synthetic'), [{ type: 'add_nodes', nodes: [node] }]).workflow

  it('can refresh label and revision and undo without rebinding the original', () => {
    const refreshed = { ...node, data: { ...node.data, label: '新名称', sourceRevision: node.data.sourceRevision + 1 } }
    const update: CanvasOperation[] = [{ type: 'replace_nodes', nodes: [refreshed] }]
    const changed = reduceCanvasOperations(workflow, update).workflow
    expect(changed.nodes.at(-1)).toEqual(refreshed)
    expect(reduceCanvasOperations(changed, invertCanvasOperations(workflow, update)).workflow).toEqual(workflow)
    expect(clearWorkflowNodeRunSelectionForClone(node)).toEqual(node)
    expect(() => reduceCanvasOperations(workflow, [{ type: 'replace_nodes', nodes: [
      { ...node, data: { ...node.data, documentId: 'another-document' } },
    ] }])).toThrow('rebound')
    expect(() => reduceCanvasOperations(workflow, [{ type: 'replace_nodes', nodes: [
      { ...node, type: node.type === 'director_scene' ? 'animation_source' : 'director_scene' },
    ] }])).toThrow('rebound')
  })

  it('rejects malformed bindings and extra executable or result fields, including archive fallback', () => {
    for (const patch of [
      { documentId: '' }, { documentId: 'folder/file' }, { documentId: 'file:///tmp/document' },
      { label: '  ' }, { label: 'a'.repeat(501) }, { label: 'x\u0000' },
      ...[0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, '1'].map(sourceRevision => ({ sourceRevision })),
      { script: 'not executable' }, { source: 'inline code' }, { assetId: 'fake' }, { exportId: 'fake' },
      { modelConfigId: 'fake' }, { selectedRunId: 'fake' }, { outputUrl: 'fake' },
    ]) {
      const malformed = { ...node, data: { ...node.data, ...patch } }
      expect(sanitizeWorkflowNodeValue(malformed)).toEqual({ code: 'invalid_node' })
      expect(sanitizeWorkflowArchiveDocument({ ...createCanvasPrimaryWorkflow('synthetic'), nodes: [malformed] })).toBeUndefined()
    }
    expect(sanitizeWorkflowNodeValue({ ...node, importedSelection: {} })).toEqual({ code: 'invalid_node' })
  })

  it('is neither a generation target nor an asset or exported output', () => {
    const catalog = vi.fn()
    const input = { workflow, targetNodeId: node.id, selections: {}, candidates: {}, artifacts: {}, catalog }
    expect(compileCanvasGraphGenerationInput(input)).toMatchObject({ ok: false, diagnostics: [{ code: 'invalid_graph' }] })
    expect(catalog).not.toHaveBeenCalled()
    expect(canReplaceWorkflowNodeMaterial(node)).toBe(false)
    const fakeOutput: WorkflowEdge = { id: 'fake', sourceNodeId: node.id, sourceHandle: 'video',
      targetNodeId: 'video-1', targetHandle: 'referenceVideos', order: 0 }
    const incoming: WorkflowEdge = { id: 'input', sourceNodeId: 'prompt-1', sourceHandle: 'text',
      targetNodeId: node.id, targetHandle: 'prompt', order: 0 }
    for (const edge of [fakeOutput, incoming]) {
      expect(validateWorkflowConnection(workflow, edge).ok).toBe(false)
      const invalid = { ...workflow, edges: [...workflow.edges, edge] }
      expect(sanitizeWorkflowDocument(invalid)).toBeUndefined()
      expect(sanitizeWorkflowArchiveDocument(invalid)).toBeUndefined()
    }
    expect(resolveCanvasInputBinding(workflow, fakeOutput).ok).toBe(false)
    expect(resolveCanvasInputBinding(workflow, { ...fakeOutput, binding: {
      mode: 'pinned', sourceNodeId: node.id, runId: 'fake-run', artifactId: 'fake-export',
    } }).ok).toBe(false)
  })
})
