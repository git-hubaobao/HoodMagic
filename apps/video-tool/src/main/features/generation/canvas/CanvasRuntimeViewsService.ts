import type { ImageGenerationRuntime } from '../image/ImageGenerationRuntime'
import type { TextGenerationRuntime } from '../text/TextGenerationRuntime'
import type { VideoGenerationRuntime } from '../video/VideoGenerationRuntime'
import type { CanvasRuntimeViewsDto, CanvasRuntimeViewsRequest } from '../../../../shared/ipc/canvasRuntimeViews'

type NodeViewRuntime<View> = Readonly<{
  getNodeView: (workflowId: string, nodeId: string) => Promise<View>
}>

type CanvasRuntimeViewsServiceDependencies = Readonly<{
  textRuntime: Pick<TextGenerationRuntime, 'getNodeView'>
  imageRuntime: Pick<ImageGenerationRuntime, 'getNodeView'>
  videoRuntime: Pick<VideoGenerationRuntime, 'getNodeView'>
}>

/**
 * Batches the renderer's initial Canvas runtime projection behind one trusted
 * IPC request. Each value is produced by its existing media runtime so the
 * established V2 node-view DTO semantics remain unchanged.
 */
export class CanvasRuntimeViewsService {
  constructor(private readonly dependencies: CanvasRuntimeViewsServiceDependencies) {}

  async getViews(request: CanvasRuntimeViewsRequest): Promise<CanvasRuntimeViewsDto> {
    const [textViews, imageViews, videoViews] = await Promise.all([
      this.loadViews(request.workflowId, request.textNodeIds, this.dependencies.textRuntime),
      this.loadViews(request.workflowId, request.imageNodeIds, this.dependencies.imageRuntime),
      this.loadViews(request.workflowId, request.videoNodeIds, this.dependencies.videoRuntime),
    ])
    return Object.freeze({
      workflowId: request.workflowId,
      textViews,
      imageViews,
      videoViews,
    })
  }

  private async loadViews<View>(
    workflowId: string,
    nodeIds: readonly string[],
    runtime: NodeViewRuntime<View>,
  ): Promise<readonly (readonly [nodeId: string, view: View])[]> {
    const views = await Promise.all(
      nodeIds.map(async (nodeId) => Object.freeze([nodeId, await runtime.getNodeView(workflowId, nodeId)] as const)),
    )
    return Object.freeze(views)
  }
}
