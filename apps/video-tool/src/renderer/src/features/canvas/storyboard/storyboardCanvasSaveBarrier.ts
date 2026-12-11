import { findStoryboardInputEdge, type WorkflowDocument } from '@hoodmagic/video-core'
import { flushStoryboardBookHosts, flushStoryboardHost } from '../../storyboard/storyboardHostSessions'

/** Canvas never takes ownership of a book draft. It asks its owning hosts to finish first. */
export function storyboardCanvasRemovalBarrier(current: WorkflowDocument, next: WorkflowDocument): Promise<void> | undefined {
  const removed = current.nodes.filter(node => node.type === 'storyboard_source' && !next.nodes.some(candidate => candidate.id === node.id))
  if (!removed.length) return undefined
  return Promise.all(removed.map(node => node.type === 'storyboard_source'
    ? flushStoryboardHost(node.data.bookId, 'canvas:' + current.id + ':' + node.id) : Promise.resolve())).then(() => {})
}

export async function flushFollowingStoryboardInput(workflow: WorkflowDocument, nodeId: string): Promise<void> {
  const node = workflow.nodes.find(item => item.id === nodeId)
  if (node?.type !== 'video_generation' || node.data.storyboardInput?.retainedSnapshotId) return
  const binding = findStoryboardInputEdge(workflow, nodeId)?.binding
  if (binding?.mode === 'storyboard_row') await flushStoryboardBookHosts(binding.bookId)
}

/** Revision-only acknowledgements are safe; changed graph or owner is a new operation. */
export function storyboardCanvasGraphIdentity(workflow: WorkflowDocument): string {
  const { viewport: _viewport, revision: _revision, createdAt: _createdAt, updatedAt: _updatedAt, ...graph } = workflow
  return JSON.stringify(graph)
}


/** Preview consumes the same persisted graph as Main submission, after its source hosts save. */
export async function previewSavedCanvasStoryboardInput<T>(input: {
  workflowId: string; nodeId: string
  current(): WorkflowDocument
  flushBook(workflow: WorkflowDocument, nodeId: string): Promise<void>
  flushGraph(workflow: WorkflowDocument): Promise<WorkflowDocument>
  preview(request: { workflowId: string; nodeId: string }): Promise<T>
}): Promise<T> {
  const initial = input.current(), identity = storyboardCanvasGraphIdentity(initial)
  if (initial.id !== input.workflowId) throw { code: 'storyboard_input_changed', retryable: false }
  await input.flushBook(initial, input.nodeId)
  const acknowledged = await input.flushGraph(initial)
  if (input.current().id !== input.workflowId || storyboardCanvasGraphIdentity(input.current()) !== identity || storyboardCanvasGraphIdentity(acknowledged) !== identity)
    throw { code: 'storyboard_input_changed', retryable: false }
  return input.preview({ workflowId: acknowledged.id, nodeId: input.nodeId })
}
