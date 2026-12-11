import type { WorkflowEdge } from '@hoodmagic/video-core'
import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'

type ExecutableBinding = Exclude<NonNullable<WorkflowEdge['binding']>, { mode: 'imported' | 'storyboard_row' }>
/** Imported history must first become verified input content, never a synthetic run ID. */
export function executableWorkflowEdgeBinding(edge: WorkflowEdge): ExecutableBinding {
  if (edge.binding?.mode === 'imported') throw new WorkbenchInputError('imported_content_resolution_required', 'The imported original must be resolved by the current generation runtime before execution.')
  if (edge.binding?.mode === 'storyboard_row') throw new WorkbenchInputError('storyboard_compilation_required', 'Storyboard rows must use the Main Canvas shot compiler.')
  return edge.binding ?? { mode: 'follow_active', sourceNodeId: edge.sourceNodeId }
}
