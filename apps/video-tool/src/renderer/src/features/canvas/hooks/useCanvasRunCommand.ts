import { findStoryboardInputEdge, type WorkflowDocument } from '@hoodmagic/video-core'
import { flushFollowingStoryboardInput } from '../storyboard/storyboardCanvasSaveBarrier'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback, useRef } from 'react'

import type {
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
} from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import { audioErrorMessage } from '../../../i18n/audioErrors'
import { textGenerationErrorMessage } from '../../../i18n/textGenerationErrors'
import { isWorkflowRevisionConflict } from '../../../workflow/canvasModel'
import { type CommitCanvasDocument, commitChangedReferenceAssetNodes } from '../application/canvasSemanticOperations'
import { submitCanvasAudioRun } from './canvasAudioRunCommand'
import { submitCanvasImageRun } from './canvasImageRunCommand'
import type { CanvasRunApi, CanvasRunAutosave } from './canvasRunCommandContracts'
import { submitCanvasTextRun } from './canvasTextRunCommand'
import { submitCanvasVideoRun } from './canvasVideoRunCommand'

type UseCanvasRunCommandOptions = Readonly<{
  api: CanvasRunApi
  autosave: CanvasRunAutosave
  clearSaveTimer: () => void
  commitDocument: CommitCanvasDocument
  currentWorkflowWithAssetStatuses: () => WorkflowDocument
  disabledReasonFor: (nodeId: string) => string | undefined
  historyRef: RefObject<Readonly<{ present: WorkflowDocument }>>
  languageRef: RefObject<'en' | 'zh'>
  loadRuns: () => Promise<void>
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  runStartedLabel: string
  submissionInFlightLabel: string
  setImageGenerationViews: Dispatch<SetStateAction<ReadonlyMap<string, ImageGenerationNodeViewDto>>>
  setVideoGenerationViews: Dispatch<SetStateAction<ReadonlyMap<string, VideoGenerationNodeViewDto>>>
  setRunningNodeIds: Dispatch<SetStateAction<Set<string>>>
  setTextGenerationViews: Dispatch<SetStateAction<ReadonlyMap<string, TextGenerationNodeViewDto>>>
  videoGenerationViews: ReadonlyMap<string, VideoGenerationNodeViewDto>
}>

export const useCanvasRunCommand = ({
  api,
  autosave,
  clearSaveTimer,
  commitDocument,
  currentWorkflowWithAssetStatuses,
  disabledReasonFor,
  historyRef,
  languageRef,
  loadRuns,
  onError,
  onToast,
  runStartedLabel,
  submissionInFlightLabel,
  setImageGenerationViews,
  setVideoGenerationViews,
  setRunningNodeIds,
  setTextGenerationViews,
  videoGenerationViews,
}: UseCanvasRunCommandOptions) => {
  const submittingNodeOwnersRef = useRef(new Map<string, symbol>())
  return useCallback(
    async (nodeId: string): Promise<boolean> => {
      if (submittingNodeOwnersRef.current.has(nodeId)) {
        onError(submissionInFlightLabel)
        return false
      }
      const reason = disabledReasonFor(nodeId)
      const initialWorkflow = historyRef.current.present
      const target = initialWorkflow.nodes.find(node => node.id === nodeId)
      // A bound shot's prompt/media are Main projections, not the dormant local
      // node fields used by generic readiness. Authoritative preflight validates it.
      const storyboard = target?.type === 'video_generation' && (Boolean(target.data.storyboardInput) || Boolean(findStoryboardInputEdge(initialWorkflow,nodeId)))
      if (reason && !storyboard) {
        onError(reason)
        return false
      }

      const owner = Symbol('canvas-run-submission')
      const ownedNodeIds = new Set([nodeId])
      submittingNodeOwnersRef.current.set(nodeId, owner)
      setRunningNodeIds((current) => new Set(current).add(nodeId))
      clearSaveTimer()
      let runMediaKind: 'audio' | 'image' | 'text' | 'video' | undefined
      let submittedNodeId = nodeId
      try {
        const initial = historyRef.current.present
        const initialNode = initial.nodes.find(node => node.id === nodeId)
        const sourceIdentity = (workflow: WorkflowDocument) => {
          const node = workflow.nodes.find(item => item.id === nodeId)
          return JSON.stringify({
            workflowId: workflow.id, nodeType: node?.type,
            binding: findStoryboardInputEdge(workflow, nodeId)?.binding,
            retained: node?.type === 'video_generation' ? node.data.storyboardInput?.retainedSnapshotId : undefined,
          })
        }
        const expectedSource = sourceIdentity(initial)
        if (initialNode?.type === 'video_generation' && !initialNode.data.storyboardInput?.retainedSnapshotId &&
            findStoryboardInputEdge(initial, nodeId)?.binding?.mode === 'storyboard_row')
          await flushFollowingStoryboardInput(initial, nodeId)
        if (sourceIdentity(historyRef.current.present) !== expectedSource) throw Error('storyboard_source_changed_while_saving')
        const current = currentWorkflowWithAssetStatuses()
        const requestedNode = current.nodes.find((node) => node.id === nodeId)
        runMediaKind =
          requestedNode?.type === 'image_generation'
            ? 'image'
            : requestedNode?.type === 'audio_generation'
              ? 'audio'
              : requestedNode?.type === 'video_generation'
                ? 'video'
                : requestedNode?.type === 'text_generation'
                  ? 'text'
                  : undefined
        if (current !== historyRef.current.present) {
          commitChangedReferenceAssetNodes(commitDocument, historyRef.current.present, current)
        }
        const acknowledged = await autosave.flush(historyRef.current.present)
        // Main assigns a permanent identity when a new node is first saved.
        // Keep this invocation bound to that exact node, including when the
        // user starts generation before its first autosave has returned.
        if (!acknowledged.nodes.some((node) => node.id === nodeId)) {
          submittedNodeId = [...(acknowledged.appliedCanvasCommands ?? [])].reverse()
            .flatMap(record => record.nodeIdentityAssignments ?? [])
            .find(assignment => assignment.draftNodeId === nodeId)?.permanentNodeId ?? nodeId
        }
        const sourceNode = acknowledged.nodes.find((node) => node.id === submittedNodeId)
        if (!sourceNode || sourceNode.type !== requestedNode?.type) {
          throw new Error('The saved generation node is unavailable.')
        }
        // A document event may expose the permanent ID before this flush's IPC
        // reply. Another click can already own that ID while this call owns only
        // the draft ID. Exactly one invocation may proceed to Main submission.
        const submittedOwner = submittingNodeOwnersRef.current.get(submittedNodeId)
        if (submittedOwner && submittedOwner !== owner) {
          onError(submissionInFlightLabel)
          return false
        }
        submittingNodeOwnersRef.current.set(submittedNodeId, owner)
        ownedNodeIds.add(submittedNodeId)
        setRunningNodeIds((current) => {
          const next = new Set(current)
          next.delete(nodeId)
          next.add(submittedNodeId)
          return next
        })

        const identity = {
          workflowId: acknowledged.id,
          nodeId: submittedNodeId,
          expectedWorkflowRevision: acknowledged.revision,
        } as const
        const preflight = await api.preflightCanvasNodeGeneration(identity)
        if (!preflight.ok) {
          const diagnostic = preflight.diagnostics[0]
          throw Object.assign(new Error(diagnostic?.message ?? 'Canvas generation preflight failed.'), {
            code: diagnostic?.code ?? 'canvas_generation_preflight_failed',
            diagnostics: preflight.diagnostics,
          })
        }

        if (sourceNode?.type === 'audio_generation') {
          await submitCanvasAudioRun({
            api,
            node: sourceNode,
            workflow: acknowledged,
          })
          onToast(runStartedLabel, undefined, 'success')
          return true
        }
        if (sourceNode?.type === 'text_generation') {
          await submitCanvasTextRun({
            api,
            node: sourceNode,
            setTextGenerationViews,
            workflow: acknowledged,
            isCurrent: () => historyRef.current.present.id === acknowledged.id,
          })
          onToast(runStartedLabel, undefined, 'success')
          return true
        }
        if (sourceNode?.type === 'image_generation') {
          await submitCanvasImageRun({
            api,
            node: sourceNode,
            setImageGenerationViews,
            workflow: acknowledged,
          })
          onToast(runStartedLabel, undefined, 'success')
          return true
        }
        if (sourceNode?.type === 'video_generation') {
          await submitCanvasVideoRun({
            api,
            node: sourceNode,
            setVideoGenerationViews,
            videoGenerationViews,
            workflow: acknowledged,
          })
          onToast(runStartedLabel, undefined, 'success')
          return true
        }

        throw new Error('Canvas generation is unavailable for this node type.')
      } catch (error) {
        const revisionConflict = isWorkflowRevisionConflict(error)
        if (revisionConflict) autosave.reportConflict(error)
        void loadRuns()
        onError(
          runMediaKind === 'audio'
            ? (audioErrorMessage(error, languageRef.current, true) ??
                rendererErrorMessage(error, languageRef.current, 'workflow.run'))
            : runMediaKind === 'text'
              ? textGenerationErrorMessage(
                  revisionConflict ? { code: 'workflow_revision_conflict' } : error,
                  languageRef.current,
                )
              : rendererErrorMessage(
                  error,
                  languageRef.current,
                  runMediaKind === 'image' ? 'image.submit' : 'workflow.run',
                ),
        )
        return false
      } finally {
        const releasedNodeIds: string[] = []
        for (const ownedNodeId of ownedNodeIds) {
          if (submittingNodeOwnersRef.current.get(ownedNodeId) !== owner) continue
          submittingNodeOwnersRef.current.delete(ownedNodeId)
          releasedNodeIds.push(ownedNodeId)
        }
        setRunningNodeIds((current) => {
          const next = new Set(current)
          for (const releasedNodeId of releasedNodeIds) next.delete(releasedNodeId)
          return next
        })
      }
    },
    [
      api,
      autosave,
      clearSaveTimer,
      commitDocument,
      currentWorkflowWithAssetStatuses,
      disabledReasonFor,
      historyRef,
      languageRef,
      loadRuns,
      onError,
      onToast,
      runStartedLabel,
      setImageGenerationViews,
      setVideoGenerationViews,
      setRunningNodeIds,
      setTextGenerationViews,
      submissionInFlightLabel,
      videoGenerationViews,
    ],
  )
}
