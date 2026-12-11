import { validateWorkflowConnection, type WorkflowDocument, type WorkflowEdge } from '@hoodmagic/video-core'
import type { StoryboardRuntime } from '../../../workbench/storyboard/StoryboardRuntime'

/** Invoked within the existing serialized graph mutation, before publication. */
export async function validateStoryboardCanvasReference(runtime: StoryboardRuntime, workflow: WorkflowDocument, edge: WorkflowEdge): Promise<void> {
  const result = validateWorkflowConnection(workflow, edge)
  if (!result.ok || edge.binding?.mode !== 'storyboard_row') throw Error('Invalid storyboard row connection.')
  const binding = edge.binding
  const document = await runtime.documents.get(binding.bookId)
  if (document.book.deletedAt || !document.rows.some(row => row.rowId === binding.rowId && !row.deletedAt))
    throw Error('The storyboard book or row is unavailable. Restore the source before connecting it.')
}
