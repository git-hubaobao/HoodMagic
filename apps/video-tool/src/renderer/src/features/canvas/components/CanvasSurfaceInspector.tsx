import { type JSX, useEffect, useRef, useSyncExternalStore } from 'react'
import { useModalFocus } from '../../../hooks/useModalFocus'

import type { CanvasOperationalStateFlags } from '../../../components/workflow/WorkflowNodeComponents'
import { CanvasGenerationVersionsDialog } from '../../../components/workflow/CanvasGenerationVersionsDialog'
import { canvasNodeDisplayLabel } from '../../../workflow/canvasNodeDisplayLabel'
import {
  matchesWorkflowProviderModelIdentity,
  matchesWorkflowVideoModelIdentity,
} from '../../../workflow/mediaModelCapabilities'
import type { CanvasSurfaceViewController } from '../canvasSurfaceViewTypes'
import { CanvasWorkbenchInspector } from './CanvasWorkbenchInspector'

type CanvasSurfaceInspectorProps = Readonly<{
  controller: CanvasSurfaceViewController
}>

/**
 * The former Inspector is intentionally an on-demand modal. Its underlying
 * run, artifact and diagnostic actions remain unchanged; it no longer owns a
 * column in the canvas layout or reacts to ordinary selection changes.
 */
export const CanvasSurfaceInspector = ({
  controller: { foundation, graphActions, presentation, runActions, runtimeModel },
}: CanvasSurfaceInspectorProps): JSX.Element | null => {
  const dialogRef = useRef<HTMLDivElement>(null)
  const {
    language,
    panels: {
      closeGenerationVersions,
      closeInspector,
      getGenerationVersionsNodeId,
      getNodeDetailsNodeId,
      subscribeGenerationVersions,
      subscribeNodeDetails,
    },
    runtime: { audioGenerationState, imageGenerationViews, runs, textGenerationViews, videoGenerationViews },
    runningNodeIds,
  } = foundation
  const nodeDetailsNodeId = useSyncExternalStore(subscribeNodeDetails, getNodeDetailsNodeId, getNodeDetailsNodeId)
  const generationVersionsNodeId = useSyncExternalStore(
    subscribeGenerationVersions,
    getGenerationVersionsNodeId,
    getGenerationVersionsNodeId,
  )
  const {
    derived: { modifiedNodeIds },
    mutationsDisabled,
    workflow,
  } = runtimeModel
  const selectedNode = nodeDetailsNodeId ? workflow.nodes.find((node) => node.id === nodeDetailsNodeId) : undefined
  const generationVersionsNode = generationVersionsNodeId
    ? workflow.nodes.find((node) => node.id === generationVersionsNodeId)
    : undefined
  const textHistoryRevision = generationVersionsNode?.type === 'text_generation'
    ? (textGenerationViews.get(generationVersionsNode.id)?.runs ?? [])
      .map((run) => `${run.id}:${run.revision}:${run.status}`).join('|')
    : undefined
  const loadRunsRef = useRef(runtimeModel.loadRuns)
  loadRunsRef.current = runtimeModel.loadRuns
  useEffect(() => {
    if (textHistoryRevision === undefined) return
    // Opening history and durable run changes require fresh transient Main
    // capabilities. Do not poll or derive recovery/cancellation from status.
    const controller = new AbortController()
    void loadRunsRef.current(controller.signal)
    return () => controller.abort()
  }, [generationVersionsNodeId, textHistoryRevision, workflow.id])

  useModalFocus({ active: Boolean(selectedNode), dialogRef, onClose: closeInspector })

  const generationVersionsDialog = generationVersionsNode
    ? generationVersionsNode.type === 'text_generation'
      ? (() => {
          const view = textGenerationViews.get(generationVersionsNode.id)
          return (
            <CanvasGenerationVersionsDialog
              artifacts={view?.artifacts ?? []}
              disabled={mutationsDisabled}
              language={language}
              mediaKind="text"
              nodeLabel={canvasNodeDisplayLabel(generationVersionsNode, language)}
              onClose={closeGenerationVersions}
              onPin={(runId, artifactId) => runActions.pinTextArtifact(generationVersionsNode.id, runId, artifactId)}
              onResumeAuto={() => runActions.resumeTextAutoSelection(generationVersionsNode.id)}
              runs={view?.runs ?? []}
              selectionArtifactId={view?.selection?.artifactId}
              selectionPolicy={view?.selection?.policy}
            />
          )
        })()
      : generationVersionsNode.type === 'image_generation'
        ? (() => {
            const view = imageGenerationViews.get(generationVersionsNode.id)
            return (
              <CanvasGenerationVersionsDialog
                activeArtifactId={view?.activeArtifact?.id}
                artifacts={view?.artifacts ?? []}
                disabled={mutationsDisabled}
                language={language}
                mediaKind="image"
                nodeLabel={canvasNodeDisplayLabel(generationVersionsNode, language)}
                onClose={closeGenerationVersions}
                onPin={(runId, artifactId) =>
                  runActions.pinImageGenerationArtifact(generationVersionsNode.id, runId, artifactId)
                }
                onResumeAuto={() => runActions.resumeImageAutoSelection(generationVersionsNode.id)}
                runs={view?.runs ?? []}
                selectionArtifactId={view?.selection?.artifactId}
                selectionPolicy={view?.selection?.policy}
              />
            )
          })()
        : generationVersionsNode.type === 'video_generation'
          ? (() => {
              const view = videoGenerationViews.get(generationVersionsNode.id)
              return (
                <CanvasGenerationVersionsDialog
                  activeArtifactId={view?.activeArtifact?.id}
                  artifacts={view?.artifacts ?? []}
                  disabled={mutationsDisabled}
                  language={language}
                  mediaKind="video"
                  nodeLabel={canvasNodeDisplayLabel(generationVersionsNode, language)}
                  onClose={closeGenerationVersions}
                  onPin={(runId, artifactId) =>
                    runActions.videoActions.pinVideoArtifact(generationVersionsNode.id, runId, artifactId)
                  }
                  onResumeAuto={() => runActions.videoActions.resumeVideoAutoSelection(generationVersionsNode.id)}
                  runs={view?.runs ?? []}
                  selectionArtifactId={view?.selection?.artifactId}
                  selectionPolicy={view?.selection?.policy}
                />
              )
            })()
          : generationVersionsNode.type === 'audio_generation'
            ? (() => {
                const view = audioGenerationState.views.get(generationVersionsNode.id)
                return (
                  <CanvasGenerationVersionsDialog
                    activeArtifactId={view?.activeArtifact?.id}
                    artifacts={view?.artifacts ?? []}
                    disabled={mutationsDisabled}
                    language={language}
                    mediaKind="audio"
                    nodeLabel={canvasNodeDisplayLabel(generationVersionsNode, language)}
                    onClose={closeGenerationVersions}
                    onPin={(runId, artifactId) =>
                      runActions.audioGenerationActions.pin(generationVersionsNode.id, runId, artifactId)
                    }
                    onResumeAuto={() => runActions.audioGenerationActions.resume(generationVersionsNode.id)}
                    runs={view?.runs ?? []}
                    selectionArtifactId={view?.selection?.artifactId}
                    selectionPolicy={view?.selection?.policy}
                  />
                )
              })()
            : null
    : null

  if (!selectedNode) return generationVersionsDialog
  const selectedRuns = runs.filter((run) => run.nodeId === selectedNode.id)
  const selectedTextGenerationView =
    selectedNode.type === 'text_generation' ? textGenerationViews.get(selectedNode.id) : undefined
  const selectedImageGenerationView =
    selectedNode.type === 'image_generation' ? imageGenerationViews.get(selectedNode.id) : undefined
  const audioGenerationView = audioGenerationState.views.get(selectedNode.id)
  const videoGenerationView =
    selectedNode.type === 'video_generation' ? videoGenerationViews.get(selectedNode.id) : undefined
  const operationalStateFlags: CanvasOperationalStateFlags =
    selectedNode.type === 'text_generation'
      ? {
          missing: selectedTextGenerationView?.selection?.availability === 'missing',
          stale: selectedTextGenerationView?.stale === true || modifiedNodeIds.has(selectedNode.id),
          unconfigured: !runActions.nodeActions.textModelOptions?.some((option) =>
            matchesWorkflowProviderModelIdentity(selectedNode.data, option),
          ),
        }
      : selectedNode.type === 'image_generation'
        ? {
            missing: selectedImageGenerationView?.selection?.availability === 'missing',
            stale: selectedImageGenerationView?.stale === true || modifiedNodeIds.has(selectedNode.id),
            unconfigured: !runActions.nodeActions.imageModelOptions?.some(
              (option) =>
                option.id === selectedNode.data.modelConfigId &&
                option.providerProfileId === selectedNode.data.providerProfileId,
            ),
          }
        : selectedNode.type === 'video_generation'
          ? {
              missing: videoGenerationView?.selection?.availability === 'missing',
              stale: videoGenerationView?.stale === true || modifiedNodeIds.has(selectedNode.id),
              unconfigured: !runActions.nodeActions.videoModelOptions?.some((option) =>
                matchesWorkflowVideoModelIdentity(selectedNode.data, option),
              ),
            }
          : selectedNode.type === 'audio_generation'
            ? {
                missing: audioGenerationView?.selection?.availability === 'missing',
                stale: audioGenerationView?.stale === true || modifiedNodeIds.has(selectedNode.id),
                unconfigured:
                  audioGenerationState.availability.reason === 'configuration_required' ||
                  (audioGenerationState.availability.available &&
                    audioGenerationState.availability.runtimeV2Enabled &&
                    audioGenerationView?.runtimeV2Enabled !== false &&
                    !audioGenerationState.modelOptions.some((option) =>
                      matchesWorkflowProviderModelIdentity(selectedNode.data, option),
                    )),
              }
            : {}

  const inspectorDialog = (
    <div
      className="canvas-node-details-backdrop"
    >
      <div
        aria-label={language === 'zh' ? '\u8282\u70b9\u7ed3\u679c\u4e0e\u8be6\u60c5' : 'Node results and details'}
        aria-modal="true"
        className="canvas-node-details-dialog"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        <CanvasWorkbenchInspector
          allRuns={runs}
          audioAvailability={audioGenerationState.availability}
          audioGenerationView={audioGenerationView}
          bindingActions={presentation.inspectorBindingActions}
          cancelAudioRun={runActions.audioGenerationActions.cancelRun}
          cancelImageRun={runActions.cancelImageRun}
          cancelTextRun={runActions.cancelTextRun}
          recoverTextRun={runActions.recoverTextRun}
          cancelVideoRun={runActions.videoActions.cancelVideoRun}
          reconcileVideoRun={runActions.videoActions.reconcileVideoRun}
          copyTextGeneration={runActions.copyTextGeneration}
          createV2AudioResult={graphActions.createV2AudioResult}
          createV2ImageResult={graphActions.createV2ImageResult}
          disabled={mutationsDisabled}
          getRetryDisabledReason={runActions.retryDisabledReasonFor}
          imageGenerationView={selectedImageGenerationView}
          language={language}
          modifiedNodeIds={modifiedNodeIds}
          node={selectedNode}
          nodeRunActions={presentation.nodeRunActions}
          operationalStateFlags={operationalStateFlags}
          onClose={closeInspector}
          pinAudioArtifact={runActions.audioGenerationActions.pin}
          pinImageGenerationArtifact={runActions.pinImageGenerationArtifact}
          pinTextArtifact={runActions.pinTextArtifact}
          pinVideoArtifact={runActions.videoActions.pinVideoArtifact}
          resumeAudioAutoSelection={runActions.audioGenerationActions.resume}
          resumeImageAutoSelection={runActions.resumeImageAutoSelection}
          resumeTextAutoSelection={runActions.resumeTextAutoSelection}
          resumeVideoAutoSelection={runActions.videoActions.resumeVideoAutoSelection}
          recoverAudioRun={runActions.audioGenerationActions.recoverRun}
          retryAudioRun={runActions.audioGenerationActions.retryRun}
          retryImageRun={runActions.retryImageRun}
          retryTextRun={runActions.retryTextRun}
          retryVideoRun={runActions.videoActions.retryVideoRun}
          runDisabledReason={
            selectedNode.type.endsWith('_generation') ? runActions.disabledReasonFor(selectedNode.id) : undefined
          }
          showConfiguration={false}
          running={runningNodeIds.has(selectedNode.id)}
          runs={selectedRuns}
          textGenerationViews={textGenerationViews}
          textGenerationView={selectedTextGenerationView}
          videoGenerationView={videoGenerationView}
          workflow={workflow}
        />
      </div>
    </div>
  )
  return generationVersionsDialog ? (
    <>
      {inspectorDialog}
      {generationVersionsDialog}
    </>
  ) : (
    inspectorDialog
  )
}
