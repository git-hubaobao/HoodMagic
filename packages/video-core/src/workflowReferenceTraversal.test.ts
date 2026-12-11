import { describe, expect, it } from 'vitest'
import { frameFixture } from './test-support/frameInputsFixture'
import { mapWorkflowNodeReferences, visitWorkflowNodeReferences, type WorkflowReference } from './workflowReferenceTraversal'
import type { WorkflowNode } from './shared/types/workflow'
import { encodeWorkflowMaterialMention } from './workflowMention'

describe('Typed workflow reference traversal', () => {
  it('visits hidden frame versions and attachment identities without mutating input', () => {
    const node = frameFixture().nodes.at(-1)! as Extract<WorkflowNode, {type: 'video_generation'}>
    node.data.videoOperationDrafts = {normal: structuredClone(node.data)}
    node.data.annotationDocument = {id: 'annotation', version: 2, sourceRevision: 'revision'}
    node.data.attachments = [{kind: 'document_asset', assetId: 'document'}]
    node.data.transferRecipe = {version: 1, source: 'chat_result', missingFields: [], inputs: [{key: 'video:primary', mediaKind: 'video', role: 'primary', order: 0, state: 'retained', assetId: 'retained', contentId: 'content'}]}
    const before = structuredClone(node), references: WorkflowReference[] = []
    visitWorkflowNodeReferences(node, ref => references.push(ref))
    expect(node).toEqual(before)
    expect(references).toEqual(expect.arrayContaining([
      expect.objectContaining({kind: 'artifact', id: 'A-V1-image-2', path: 'node.data.videoOperationDrafts.normal.frameInputs.slots.0.source.artifactId'}),
      expect.objectContaining({kind: 'annotation', id: 'annotation'}),
      expect.objectContaining({kind: 'asset', id: 'document'}),
      expect.objectContaining({kind: 'asset', id: 'retained'}),
      expect.objectContaining({kind: 'content', id: 'content'}),
    ]))
  })
  it('maps retained origins and structured mentions while leaving normal document text intact', () => {
    const original = frameFixture().nodes[0]! as Extract<WorkflowNode, {type: 'image_generation'}>
    original.data.prompt = `edge-old ${encodeWorkflowMaterialMention('edge:edge-old')}`
    const node: WorkflowNode = {id: 'A', type: 'image_asset', position: {x: 0, y: 0}, data: {assetId: 'asset', assetUrl: 'url', name: 'A', status: 'Active', namespace: 'public'}, materialOrigin: {node: original, incomingEdges: [{id: 'edge-old', sourceNodeId: 'B', sourceHandle: 'image', targetNodeId: 'A', targetHandle: 'referenceImages', order: 0}]}}
    const mapped = mapWorkflowNodeReferences(node, ref => ref.kind === 'edge' ? 'edge-new' : ref.kind === 'node' ? `new-${ref.id}` : ref.id)
    expect(mapped.materialOrigin?.node).toMatchObject({id: 'new-A', data: {prompt: `edge-old ${encodeWorkflowMaterialMention('edge:edge-new')}`}})
    expect(mapped.materialOrigin?.incomingEdges[0]).toMatchObject({id: 'edge-new', sourceNodeId: 'new-B', targetNodeId: 'new-A'})
  })
  it('retains the fixed owner on an archived frame candidate when copying a converted node', () => {
    const original = frameFixture().nodes.at(-1)! as Extract<WorkflowNode, {type: 'video_generation'}>
    const incoming = frameFixture().edges
    const node: WorkflowNode = {id: original.id, type: 'video_asset', position: original.position, data: {assetId: 'asset', assetUrl: 'url', name: 'V', status: 'Active', namespace: 'public'}, materialOrigin: {node: original, incomingEdges: incoming}}
    const mapped = mapWorkflowNodeReferences(node, ref => ref.kind === 'node' && ref.ownership === 'graph' ? `new-${ref.id}` : ref.kind === 'edge' ? `new-${ref.id}` : ref.id)
    expect(mapped.materialOrigin?.incomingEdges[0]).toMatchObject({id: 'new-edge-A', sourceNodeId: 'A', targetNodeId: 'new-video'})
    expect(mapped.materialOrigin?.node.data).toMatchObject({frameInputs: {slots: [{edgeId: 'new-edge-A', sourceNodeId: 'A'}, {edgeId: 'new-edge-B', sourceNodeId: 'B'}]}})
  })

})

it('preserves an archived pinned primary even when it also has an asset presentation', () => {
  const original = frameFixture().nodes.at(-1)! as Extract<WorkflowNode, {type: 'video_generation'}>
  original.data.primarySourceNodeId = 'A'
  original.data.primarySource = {kind: 'asset', assetId: 'presentation'}
  const node: WorkflowNode = {id: 'video', type: 'video_asset', position: original.position, data: {assetId: 'outer', assetUrl: 'url', name: 'V', status: 'Active', namespace: 'public'}, materialOrigin: {node: original, incomingEdges: [{id: 'edge-primary', sourceNodeId: 'A', targetNodeId: 'video', sourceHandle: 'video', targetHandle: 'referenceVideos', order: 0, binding: {mode: 'pinned', sourceNodeId: 'A', runId: 'run', artifactId: 'artifact'}}]}}
  const mapped = mapWorkflowNodeReferences(node, ref => ref.kind === 'node' && ref.ownership === 'graph' ? `copy-${ref.id}` : ref.id)
  expect(mapped.materialOrigin?.node.data).toMatchObject({primarySourceNodeId: 'A'})
  expect(mapped.materialOrigin?.incomingEdges[0]?.sourceNodeId).toBe('A')
})
