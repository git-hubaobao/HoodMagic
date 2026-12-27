import type { ImageGenerationRuntime } from '../image/ImageGenerationRuntime'
import type { TextGenerationRuntime } from '../text/TextGenerationRuntime'
import type { VideoGenerationRuntime } from '../video/VideoGenerationRuntime'
import type { CanvasRuntimeViewsDto, CanvasRuntimeViewsRequest } from '../../../../shared/ipc/canvasRuntimeViews'

type NodeViewRuntime<View> = Readonly<{
  createNodeViewReader?: (workflowId: string) => (nodeId: string) => Promise<View>
  getNodeView: (workflowId: string, nodeId: string) => Promise<View>
}>

type CanvasRuntimeViewsServiceDependencies = Readonly<{
  textRuntime: Pick<TextGenerationRuntime, 'getNodeView'>
  imageRuntime: Pick<ImageGenerationRuntime, 'getNodeView'>
  videoRuntime: Pick<VideoGenerationRuntime, 'getNodeView'>
}>

const MAX_ACTIVE_READS = 8

/**
 * Batches the renderer's initial Canvas runtime projection behind one trusted
 * IPC request. Each value is produced by its existing media runtime so the
 * established V2 node-view DTO semantics remain unchanged.
 */
export class CanvasRuntimeViewsService {
  // One pool per Main runtime, not per request/media kind: a second board
  // can start hydrating before the first projection has finished.
  private slots = MAX_ACTIVE_READS
  private readonly waiting: Array<() => void> = []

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
    const project = runtime.createNodeViewReader?.(workflowId) ?? ((id: string) => runtime.getNodeView(workflowId, id))
    const views = new Array<readonly [string, View]>(nodeIds.length)
    let next = 0
    const read = async () => {
      while (next < nodeIds.length) {
        if (this.slots > 0) this.slots--
        else await new Promise<void>(resolve => this.waiting.push(resolve))
        try {
          if (next >= nodeIds.length) return
          const index = next++
          const nodeId = nodeIds[index]!
          views[index] = Object.freeze([nodeId, await project(nodeId)] as const)
        } catch (error) {
          next = nodeIds.length
          throw error
        } finally {
          const resume = this.waiting.shift()
          if (resume) resume()
          else this.slots++
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(MAX_ACTIVE_READS, nodeIds.length) }, read))
    return Object.freeze(views)
  }
}
