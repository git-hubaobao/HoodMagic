import {
  createStoryboardRowEdge,
  validateWorkflowConnection,
  type WorkflowDocument,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
export function connectStoryboardCanvasRow(
  workflow: WorkflowDocument,
  sourceId: string,
  rowId: string,
  targetId: string,
  edgeId: string = crypto.randomUUID(),
): WorkflowDocument {
  const source = workflow.nodes.find((node) => node.id === sourceId)
  const target = workflow.nodes.find(
    (node): node is WorkflowVideoGenerationNode => node.id === targetId && node.type === 'video_generation',
  )
  if (source?.type !== 'storyboard_source' || !target)
    throw Error('A storyboard row requires an ordinary video target.')
  const edge = createStoryboardRowEdge(source, rowId, targetId, edgeId)
  const result = validateWorkflowConnection(workflow, edge)
  if (!result.ok) throw Error(result.issues[0]?.message ?? 'The storyboard input conflicts with this target.')
  const replacement = {
    ...target,
    data: {
      ...target.data,
      generationMode: 'reference' as const,
      storyboardInput: {
        overrides: {},
        bindingPolicyVersion: 1 as const,
        source: { bookId: source.data.bookId, rowId },
      },
    },
  }
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => (node.id === targetId ? replacement : node)),
    edges: [...workflow.edges, edge],
  }
}
