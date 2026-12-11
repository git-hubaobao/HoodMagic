import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { ProviderRuntimeCatalogPublicDto, VideoToolApi } from '../../../shared/video'
import type { CanvasQueryClient, CanvasQueryOptions } from '../features/canvas/application/CanvasQueryClient'

export {
  CanvasQueryClient,
  type CanvasQueryOptions,
  type CanvasQueryOutcome,
  type CanvasRuntimeQuery,
  type CanvasRuntimeQuerySnapshot,
} from '../features/canvas/application/CanvasQueryClient'
export { type CanvasViewState, readCanvasViewState, writeCanvasViewState } from './canvasViewState'
export * from './canvasWorkbenchSupport'
export { useCanvasWorkflowRuntimeViews } from './canvasWorkflowRuntime'

export type LoadCanvasWorkflowOptions = Readonly<{
  api: Pick<VideoToolApi, 'saveWorkflow'>
  itemId: string
  providerRuntimeCatalog?: ProviderRuntimeCatalogPublicDto
  isCurrent: () => boolean
  maxConflictRetries?: number
  queryClient: Pick<CanvasQueryClient, 'getWorkflow'>
  signal?: AbortSignal
}>

export const loadCanvasWorkflow = async ({
  itemId,
  isCurrent,
  queryClient,
  signal,
}: LoadCanvasWorkflowOptions): Promise<WorkflowDocument | undefined> => {
  const queryOptions: CanvasQueryOptions | undefined = signal ? { signal } : undefined
  const outcome = await queryClient.getWorkflow(itemId, queryOptions)
  if (outcome.status !== 'ready' || !isCurrent()) return undefined
  return outcome.value
}
