import type { WorkflowDocument } from '@hoodmagic/video-core'
import { canvasAvTimeline } from '../../../workflow/canvasAvRoutes'

/** Existing graph output recipes and named separation inputs have not moved to the new editor. */
export function canvasSequenceCanAdopt(workflow: WorkflowDocument, nodeId: string): boolean {
  const timeline = canvasAvTimeline(workflow, nodeId)
  return Boolean(timeline && !timeline.routes.length && !timeline.outputs.length && !timeline.hasFrozenInputs)
}
