import type {
  AssetType,
  WorkflowDocument,
  WorkflowNode,
  WorkflowNodeRun,
  WorkflowTargetHandle,
} from '@hoodmagic/video-core'
import type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
} from '../../../../shared/video'

export type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
}

export type CanvasInspectorLanguage = 'zh' | 'en'

export type NodeRunActionError = Readonly<{
  code: string
  message: string
}>

export type NodeRunActionResult<T = undefined> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; error: NodeRunActionError }>

export type SelectOutputCommand = Readonly<{
  nodeId: string
  runId: string
  outputId?: string
}>

export type CreateResultNodeCommand = Readonly<{
  nodeId: string
  runId: string
  outputId?: string
}>

export type NodeRunActions = Readonly<{
  run(nodeId: string): Promise<NodeRunActionResult>
  cancel(runId: string): Promise<NodeRunActionResult>
  retry(runId: string): Promise<NodeRunActionResult>
  selectOutput(command: SelectOutputCommand): Promise<NodeRunActionResult>
  createResultNode(command: CreateResultNodeCommand): Promise<NodeRunActionResult>
  downloadArtifact(artifactId: string): Promise<NodeRunActionResult>
  revealArtifact(artifactId: string): Promise<NodeRunActionResult>
}>

export type CanvasInspectorBindingActions = Readonly<{
  addReference(
    nodeId: string,
    targetHandle: WorkflowTargetHandle,
    mediaType: AssetType,
    anchor: HTMLButtonElement,
  ): Promise<NodeRunActionResult>
  reorderReference(
    nodeId: string,
    targetHandle: WorkflowTargetHandle,
    fromIndex: number,
    toIndex: number,
  ): Promise<NodeRunActionResult>
  disconnectReference(edgeId: string): Promise<NodeRunActionResult>
  setEdgeBinding?(
    edgeId: string,
    binding: Readonly<{ mode: 'follow_active' }> | Readonly<{ mode: 'pinned'; runId: string; artifactId: string }>,
  ): Promise<NodeRunActionResult>
}>

export type CanvasInspectorActionInvoker = Readonly<{
  error?: NodeRunActionError | undefined
  invoke(key: string, action: () => Promise<NodeRunActionResult>): Promise<void>
  isPending(key: string): boolean
}>

export type CanvasInspectorSectionProps = Readonly<{
  language: CanvasInspectorLanguage
  workflow: WorkflowDocument
  node: WorkflowNode
  textGenerationViews: ReadonlyMap<string, TextGenerationNodeViewDto>
  runs: readonly WorkflowNodeRun[]
  allRuns: readonly WorkflowNodeRun[]
  disabled: boolean
  actions: NodeRunActions
  getRetryDisabledReason(run: WorkflowNodeRun): string | undefined
  bindingActions?: CanvasInspectorBindingActions | undefined
  actionInvoker: CanvasInspectorActionInvoker
}>

export const nodeRunActionSucceeded = <T = undefined>(value?: T): NodeRunActionResult<T> => ({
  ok: true,
  value: value as T,
})

const artifactIdForRun = (run: WorkflowNodeRun): string | undefined => {
  if (run.mediaKind === 'image') return run.output?.artifacts[0]?.source.artifactId
  // Video runs predate the unified Artifact domain. Their task identity is the
  // compatibility key until B05/B08 materializes a first-class video artifact.
  return run.taskId
}

export const getRunArtifactId = artifactIdForRun
