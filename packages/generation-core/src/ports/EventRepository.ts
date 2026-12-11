import type { NewGenerationRunEvent, PersistedGenerationRunEvent } from '../event'

export interface EventRepository {
  appendEvents(events: readonly NewGenerationRunEvent[]): Promise<readonly PersistedGenerationRunEvent[]>
  readEvents(
    workflowId: string,
    afterWorkflowSequence: number,
    limit: number,
  ): Promise<readonly PersistedGenerationRunEvent[]>
  getEventWatermark(workflowId: string): Promise<number>
}
