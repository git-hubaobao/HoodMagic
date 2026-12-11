import type { ImageGenerationNodeViewDto } from './imageGeneration'
import type { TextGenerationNodeViewDto } from './textGeneration'
import type { VideoGenerationNodeViewDto } from './videoGeneration'

/** Main-owned Canvas runtime projection. Its request contains graph identities only. */
export const CANVAS_RUNTIME_VIEWS_IPC_CHANNELS = {
  getViews: 'video-tool:canvas-runtime-views',
} as const

export type CanvasRuntimeViewsRequest = Readonly<{
  workflowId: string
  textNodeIds: readonly string[]
  imageNodeIds: readonly string[]
  videoNodeIds: readonly string[]
}>

export type CanvasRuntimeViewsDto = Readonly<{
  workflowId: string
  textViews: readonly (readonly [nodeId: string, view: TextGenerationNodeViewDto])[]
  imageViews: readonly (readonly [nodeId: string, view: ImageGenerationNodeViewDto])[]
  videoViews: readonly (readonly [nodeId: string, view: VideoGenerationNodeViewDto])[]
}>

export type CanvasRuntimeViewsIpcApi = Readonly<{
  getCanvasRuntimeViews: (request: CanvasRuntimeViewsRequest) => Promise<CanvasRuntimeViewsDto>
}>
