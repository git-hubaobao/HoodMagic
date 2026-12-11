import type { WorkflowDocument } from '@hoodmagic/video-core'
import { type CanvasCommand, isCanvasCommandCapacityDisabled } from '../../workflow/canvasCommandModel'

export { isCanvasCommandCapacityDisabled } from '../../workflow/canvasCommandModel'
export { isVideoPromptMaterialLibraryTarget } from '../../workflow/canvasWorkflowLoader'

export const hasCanvasImageGenerationNode = (workflow: WorkflowDocument): boolean =>
  workflow.nodes.some((node) => node.type === 'image_generation' || node.type === 'image_result')

export const createCanvasMenuCommandDisabled =
  (
    runtimeModel: Readonly<{ workflow: WorkflowDocument }>,
    disabledReasonFor: (nodeId: string) => unknown,
  ): ((command: CanvasCommand) => boolean) =>
  (command) =>
    (command.type === 'run-node' && Boolean(disabledReasonFor(command.nodeId))) ||
    isCanvasCommandCapacityDisabled(runtimeModel.workflow, command)
