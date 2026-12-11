import type { WorkflowDocument } from '@hoodmagic/video-core'
import { isWorkflowFrameMode, workflowExecutionInputEdges } from '@hoodmagic/video-core'

import type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
} from '../../../../../shared/video'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import { textInputRunDisabledReason } from '../../../components/workflow/textInputPresentation'
import { specializedVideoIssue } from '../../../components/generation/specializedVideoReadiness'
import { textNodeRunPresentation } from '../../../components/workflow/textNodeRunPresentation'
import { videoReadinessLabel } from '../../../views/generation/videoGenerationModel'
import type { WorkflowTextModelOption, WorkflowVideoModelOption } from '../../../components/workflow/workflowNodeModels'

export type CanvasRunEligibilityCopy = Readonly<{
  reasons: Readonly<{
    runConflict: string
  }>
  submittingNode: string
}>

export type CanvasRunEligibilityContext = Readonly<{
  audioGenerationViews: ReadonlyMap<string, AudioGenerationNodeViewDto>
  copy: CanvasRunEligibilityCopy
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto>
  persistence: WorkflowAutosaveSnapshot
  preflightDiagnostics: ReadonlyMap<string, string | undefined>
  runningNodeIds: ReadonlySet<string>
  textGenerationViews: ReadonlyMap<string, TextGenerationNodeViewDto>
  videoGenerationViews: ReadonlyMap<string, VideoGenerationNodeViewDto>
  workflow: WorkflowDocument
  textModelOptions?: readonly WorkflowTextModelOption[]
  videoModelOptions?: readonly WorkflowVideoModelOption[]
  language?: 'zh' | 'en'
}>

const terminalStatuses = new Set(['cancelled', 'expired', 'failed', 'interrupted', 'succeeded'])

const hasActiveRun = (runs: readonly Readonly<{ status: string }>[]): boolean =>
  runs.some((run) => !terminalStatuses.has(run.status))

/**
 * Renderer eligibility intentionally covers only local UI state. Main
 * preflight owns graph validity, version bindings, model capability, prompt,
 * reference, and provider decisions.
 */
export const canvasRunDisabledReason = (context: CanvasRunEligibilityContext, nodeId: string): string | undefined => {
  if (context.persistence.status === 'conflict') return context.copy.reasons.runConflict
  const node = context.workflow.nodes.find((candidate) => candidate.id === nodeId)
  const textView = node?.type === 'text_generation' ? context.textGenerationViews.get(nodeId) : undefined
  if (node?.type === 'text_generation'
    ? textNodeRunPresentation(textView?.runs ?? [], context.runningNodeIds.has(nodeId)).active
    : context.runningNodeIds.has(nodeId)) return context.copy.submittingNode
  const storyboard = node?.type === 'video_generation' && (Boolean(node.data.storyboardInput?.retainedSnapshotId) || context.workflow.edges.some(edge=>edge.targetNodeId===nodeId&&edge.targetHandle==='shotInput'))
  if (node?.type === 'text_generation' && context.textModelOptions) {
    const reason = textInputRunDisabledReason(context.workflow, node, context.textModelOptions, context.language ?? 'en')
    if (reason) return reason
  }
  if (!storyboard && node?.type === 'video_generation' && context.videoModelOptions) {
    const model = context.videoModelOptions.find(item => node.data.modelConfigId ? item.id === node.data.modelConfigId : item.model === node.data.model && item.provider === node.data.provider)
    if (model) {
      const mode = node.data.generationMode ?? 'text_only'
      const policy = model.parameterPolicies?.[mode]
      const template = policy?.videoAgentTemplates?.find(item => item.id === node.data.minimax?.videoAgent?.templateId)
      if (template?.requiresText && !node.data.prompt?.trim()) return videoReadinessLabel('prompt', context.language === 'zh')
      const issue = specializedVideoIssue(mode, node.data, policy, model.supportsDraft, model.supportsProviderResources, model.supportsEditSession)
      if (issue) return videoReadinessLabel(issue, context.language === 'zh')
    }
  }
  if (!storyboard && node?.type === 'video_generation' && isWorkflowFrameMode(node.data.generationMode)) {
    try { workflowExecutionInputEdges(context.workflow, nodeId) }
    catch (error) { return error instanceof Error ? error.message : 'Select the missing frame inputs.' }
  }
  const views =
    node?.type === 'text_generation'
      ? context.textGenerationViews
      : node?.type === 'image_generation'
        ? context.imageGenerationViews
        : node?.type === 'audio_generation'
          ? context.audioGenerationViews
          : node?.type === 'video_generation'
            ? context.videoGenerationViews
            : undefined
  if (views && node?.type !== 'text_generation' && hasActiveRun(views.get(nodeId)?.runs ?? [])) return context.copy.submittingNode
  const preflightDiagnostic = context.preflightDiagnostics.get(nodeId)
  if (preflightDiagnostic) return preflightDiagnostic
  return undefined
}
