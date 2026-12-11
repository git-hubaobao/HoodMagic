import { describe, expect, it } from 'vitest'
import { frameFixture } from './test-support/frameInputsFixture'
import { remapCanvasWorkflowNodeIdentities } from './canvasNodeIdentityRemap'
import { encodeWorkflowMaterialMention } from './workflowMention'
import type { WorkflowNode } from './shared/types/workflow'

describe('Canvas system identity regressions', () => {
  it('S04 maps the node component of a structured direct asset mention only', () => {
    const workflow = frameFixture()
    const node = workflow.nodes[0] as Extract<WorkflowNode, {type: 'image_generation'}>
    node.data.prompt = `literal A ${encodeWorkflowMaterialMention('direct:A:asset:asset-A')}`
    const mapped = remapCanvasWorkflowNodeIdentities(workflow, [{draftNodeId: 'A', permanentNodeId: 'image-1'}])
    expect(mapped.nodes[0]!.data).toMatchObject({prompt: `literal A ${encodeWorkflowMaterialMention('direct:image-1:asset:asset-A')}`})
  })
  it('S05 maps the retained material origin with the same node identity', () => {
    const workflow = frameFixture(), original = workflow.nodes[0] as Extract<WorkflowNode, {type: 'image_generation'}>
    workflow.nodes[0] = {id: original.id, type: 'image_asset', position: original.position, data: {assetId: 'asset', assetUrl: 'url', name: 'A', status: 'Active', namespace: 'public'}, materialOrigin: {node: original, incomingEdges: []}}
    const mapped = remapCanvasWorkflowNodeIdentities(workflow, [{draftNodeId: 'A', permanentNodeId: 'image-1'}])
    expect(mapped.nodes[0]).toMatchObject({id: 'image-1', materialOrigin: {node: {id: 'image-1'}}})
  })
})
