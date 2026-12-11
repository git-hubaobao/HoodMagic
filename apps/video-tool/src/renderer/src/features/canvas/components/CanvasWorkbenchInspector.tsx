import type { WorkflowNode } from '@hoodmagic/video-core'
import type { JSX, ReactNode } from 'react'

import {
  audioGenerationMutationsDisabled,
  CanvasInspector,
  type CanvasInspectorProps,
} from '../../../components/workflow/WorkflowNodeComponents'

export { useCanvasFlowStageProps } from '../hooks/useCanvasFlowStageProps'

type TextGenerationProps = NonNullable<CanvasInspectorProps['textGeneration']>
type ImageGenerationProps = NonNullable<CanvasInspectorProps['imageGeneration']>
type AudioGenerationProps = NonNullable<CanvasInspectorProps['audioGeneration']>
type VideoGenerationProps = NonNullable<CanvasInspectorProps['videoGeneration']>

type CanvasWorkbenchInspectorProps = Readonly<{
  allRuns: CanvasInspectorProps['allRuns']
  audioAvailability: Readonly<{ available: boolean; runtimeV2Enabled: boolean }>
  audioGenerationView: AudioGenerationProps['view']
  bindingActions: NonNullable<CanvasInspectorProps['bindingActions']>
  cancelAudioRun: AudioGenerationProps['onCancel']
  cancelImageRun: ImageGenerationProps['onCancel']
  cancelTextRun: TextGenerationProps['onCancel']
  recoverTextRun?: TextGenerationProps['onRecover']
  cancelVideoRun: VideoGenerationProps['onCancel']
  reconcileVideoRun: VideoGenerationProps['onReconcile']
  copyTextGeneration: (nodeId: string) => void
  createV2AudioResult: (nodeId: string, runId: string, artifactId: string) => void
  createV2ImageResult: (nodeId: string, runId: string, artifactId: string) => void
  configurationEditor?: ReactNode
  showConfiguration?: boolean
  disabled: boolean
  getRetryDisabledReason: CanvasInspectorProps['getRetryDisabledReason']
  imageGenerationView: ImageGenerationProps['view'] | undefined
  language: CanvasInspectorProps['language']
  modifiedNodeIds: ReadonlySet<string>
  node: WorkflowNode
  nodeRunActions: CanvasInspectorProps['nodeRunActions']
  operationalStateFlags?: CanvasInspectorProps['operationalStateFlags']
  onClose: CanvasInspectorProps['onClose']
  pinAudioArtifact: (nodeId: string, runId: string, artifactId: string) => void
  pinImageGenerationArtifact: (nodeId: string, runId: string, artifactId: string) => void
  pinTextArtifact: (nodeId: string, runId: string, artifactId: string) => void
  pinVideoArtifact: (nodeId: string, runId: string, artifactId: string) => void
  resumeAudioAutoSelection: (nodeId: string) => void
  resumeImageAutoSelection: (nodeId: string) => void
  resumeTextAutoSelection: (nodeId: string) => void
  resumeVideoAutoSelection: (nodeId: string) => void
  recoverAudioRun?: AudioGenerationProps['onRecover']
  retryAudioRun: AudioGenerationProps['onRetry']
  retryImageRun: ImageGenerationProps['onRetry']
  retryTextRun: TextGenerationProps['onRetry']
  retryVideoRun: VideoGenerationProps['onRetry']
  runDisabledReason: string | undefined
  running: boolean
  runs: CanvasInspectorProps['runs']
  textGenerationViews: NonNullable<CanvasInspectorProps['textGenerationViews']>
  textGenerationView: TextGenerationProps['view'] | undefined
  videoGenerationView: VideoGenerationProps['view'] | undefined
  workflow: CanvasInspectorProps['workflow']
}>

export const CanvasWorkbenchInspector = ({
  allRuns,
  audioAvailability,
  audioGenerationView,
  bindingActions,
  cancelAudioRun,
  cancelImageRun,
  cancelTextRun,
  recoverTextRun,
  cancelVideoRun,
  reconcileVideoRun,
  copyTextGeneration,
  createV2AudioResult,
  createV2ImageResult,
  configurationEditor,
  showConfiguration,
  disabled,
  getRetryDisabledReason,
  imageGenerationView,
  language,
  modifiedNodeIds,
  node,
  nodeRunActions,
  operationalStateFlags,
  onClose,
  pinAudioArtifact,
  pinImageGenerationArtifact,
  pinTextArtifact,
  pinVideoArtifact,
  resumeAudioAutoSelection,
  resumeImageAutoSelection,
  resumeTextAutoSelection,
  resumeVideoAutoSelection,
  retryAudioRun,
  recoverAudioRun,
  retryImageRun,
  retryTextRun,
  retryVideoRun,
  runDisabledReason,
  running,
  runs,
  textGenerationViews,
  textGenerationView,
  videoGenerationView,
  workflow,
}: CanvasWorkbenchInspectorProps): JSX.Element => (
  <CanvasInspector
    allRuns={allRuns}
    bindingActions={bindingActions}
    {...(configurationEditor ? { configurationEditor } : {})}
    {...(showConfiguration === false ? { showConfiguration } : {})}
    disabled={
      node.type === 'audio_generation'
        ? audioGenerationMutationsDisabled(disabled, audioAvailability, audioGenerationView)
        : disabled
    }
    getRetryDisabledReason={getRetryDisabledReason}
    language={language}
    node={node}
    nodeRunActions={nodeRunActions}
    {...(operationalStateFlags ? { operationalStateFlags } : {})}
    onClose={onClose}
    runDisabledReason={runDisabledReason}
    running={running}
    runs={runs}
    textGenerationViews={textGenerationViews}
    {...(node.type === 'text_generation' && textGenerationView
      ? {
          textGeneration: {
            view: {
              ...textGenerationView,
              stale: textGenerationView.stale === true || modifiedNodeIds.has(node.id),
            },
            onCancel: cancelTextRun,
            onRetry: retryTextRun,
            ...(recoverTextRun ? { onRecover: recoverTextRun } : {}),
            onCopy: () => copyTextGeneration(node.id),
            onPin: (runId: string, artifactId: string) => pinTextArtifact(node.id, runId, artifactId),
            onResumeAuto: () => resumeTextAutoSelection(node.id),
          },
        }
      : {})}
    {...(node.type === 'image_generation' && imageGenerationView
      ? {
          imageGeneration: {
            view: { ...imageGenerationView, stale: imageGenerationView.stale === true || modifiedNodeIds.has(node.id) },
            onCancel: cancelImageRun,
            onRetry: retryImageRun,
            onPin: (runId: string, artifactId: string) => pinImageGenerationArtifact(node.id, runId, artifactId),
            onResumeAuto: () => resumeImageAutoSelection(node.id),
            onCreateResult: (runId: string, artifactId: string) => createV2ImageResult(node.id, runId, artifactId),
          },
        }
      : {})}
    {...(node.type === 'audio_generation' && audioGenerationView
      ? {
          audioGeneration: {
            view: { ...audioGenerationView, stale: audioGenerationView.stale === true || modifiedNodeIds.has(node.id) },
            onCancel: cancelAudioRun,
            onRetry: retryAudioRun,
            ...(recoverAudioRun ? { onRecover: recoverAudioRun } : {}),
            onPin: (runId: string, artifactId: string) => pinAudioArtifact(node.id, runId, artifactId),
            onResumeAuto: () => resumeAudioAutoSelection(node.id),
            onCreateResult: (runId: string, artifactId: string) => createV2AudioResult(node.id, runId, artifactId),
          },
        }
      : {})}
    {...(node.type === 'video_generation' && videoGenerationView
      ? {
          videoGeneration: {
            view: { ...videoGenerationView, stale: videoGenerationView.stale === true || modifiedNodeIds.has(node.id) },
            onCancel: cancelVideoRun,
            onRetry: retryVideoRun,
            onPin: (runId: string, artifactId: string) => pinVideoArtifact(node.id, runId, artifactId),
            onResumeAuto: () => resumeVideoAutoSelection(node.id),
            onReconcile: reconcileVideoRun,
          },
        }
      : {})}
    workflow={workflow}
  />
)
