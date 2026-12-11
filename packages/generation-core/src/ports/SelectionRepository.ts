import type { GenerationSelectionCommand } from '../reducers/selectionReducer'
import type { GenerationSelection } from '../selection'

export interface SelectionRepository {
  getSelection(workflowId: string, nodeId: string): Promise<GenerationSelection | undefined>
  insertSelection(selection: GenerationSelection): Promise<void>
  updateSelection(
    selectionId: string,
    expectedRevision: number,
    command: GenerationSelectionCommand,
  ): Promise<GenerationSelection>
}
