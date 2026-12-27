import { createPrimaryWorkflow, compileCanvasGraphGenerationInput, type WorkflowVideoGenerationNode, type WorkflowDocument } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { CanvasGenerationPreflightService } from './CanvasGenerationPreflightService'
import { CanvasGenerationBindingResolver } from './CanvasGenerationBindingResolver'

const graph = (mode: 'extend' | 'edit' = 'extend'): WorkflowDocument => {
  const document = createPrimaryWorkflow('extension-main')
  const source = document.nodes.find((node): node is WorkflowVideoGenerationNode => node.type === 'video_generation')!
  return {...document, revision: 1, edges: [], nodes: [{...source, data: {...source.data, functionMode: 'video_extender', generationMode: mode, prompt: 'Continue the action', modelConfigId: 'configured', primarySource: {kind: 'asset', assetId: 'source'}, extendDirection: 'forward'}}]}
}
it.each([
  ['MiniMax-H3', 'extend', 'invalid_graph'],
  // Reviewed Seedance 2.0 supports extend, but this graph has no authoritative video input.
  ['doubao-seedance-2-0-260128', 'extend', 'missing_input'],
  ['unknown-model', 'extend', 'invalid_graph'],
  ['doubao-seedance-2-5-260628', 'edit', 'invalid_graph'],
] as const)('Main rejects unavailable or input-incomplete fixed extender %s / %s with exact %s diagnostics', async (modelId, mode, diagnosticCode) => {
  const workflow = graph(mode), nodeId = workflow.nodes[0]!.id
  const capability = {providerId: 'provider', modelId, modelConfigId: 'configured', outputMediaKind: 'video' as const, acceptedInputMediaKinds: ['video' as const], annotationEditing: true}
  const service = new CanvasGenerationPreflightService({getWorkflow: async () => workflow, bindings: new CanvasGenerationBindingResolver({queries: {getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn()}}), resolveCatalogCapability: async () => capability})
  const result = await service.preflight({workflowId: workflow.id, nodeId, expectedWorkflowRevision: 1})
  expect(result).toMatchObject({ok: false, diagnostics: [expect.objectContaining({code: 'invalid_request', path: `nodes.${nodeId}.data.generationMode`})]})
  // The lower-level historical compiler must still report the original contract diagnostic.
  const compiled = compileCanvasGraphGenerationInput({workflow, targetNodeId: nodeId, catalog: () => capability, artifacts: {}, selections: {}, candidates: {}})
  expect(compiled).toMatchObject({ok: false, diagnostics: [expect.objectContaining({code: diagnosticCode})]})
})
