import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback, useRef } from 'react'

import type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
} from '../../../../../shared/video'
import type { NodeRunActions } from '../../../components/workflow/canvasInspectorTypes'
import type { WorkflowHistory } from '../../../workflow/history'
import type { CanvasNodeKeyboardIntent } from '../application/canvasKeyboardNodeActions'
import { resolveCanvasNodeKeyboardAction } from '../application/canvasKeyboardNodeActions'

type UseCanvasKeyboardNodeActionsOptions = Readonly<{
  audioGenerationViews: ReadonlyMap<string, AudioGenerationNodeViewDto>
  cancelAudioRun: (runId: string) => void | Promise<void>
  cancelImageRun: (runId: string) => void | Promise<void>
  cancelTextRun: (runId: string) => void | Promise<void>
  historyRef: RefObject<WorkflowHistory>
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto>
  nodeRunActions: NodeRunActions
  onActionError: (message: string) => void
  openInspectorForNode: (nodeId: string) => void
  pinAudioArtifact: (nodeId: string, runId: string, artifactId: string) => void | Promise<void>
  pinImageArtifact: (nodeId: string, runId: string, artifactId: string) => void | Promise<void>
  pinTextArtifact: (nodeId: string, runId: string, artifactId: string) => void | Promise<void>
  runsRef: RefObject<WorkflowNodeRun[]>
  selectedNodeIdRef: RefObject<string | undefined>
  textGenerationViews: ReadonlyMap<string, TextGenerationNodeViewDto>
}>

export const useCanvasKeyboardNodeActions = ({
  audioGenerationViews,
  cancelAudioRun,
  cancelImageRun,
  cancelTextRun,
  historyRef,
  imageGenerationViews,
  nodeRunActions,
  onActionError,
  openInspectorForNode,
  pinAudioArtifact,
  pinImageArtifact,
  pinTextArtifact,
  runsRef,
  selectedNodeIdRef,
  textGenerationViews,
}: UseCanvasKeyboardNodeActionsOptions): ((intent: CanvasNodeKeyboardIntent) => boolean) => {
  const pendingKeysRef = useRef(new Set<string>())

  return useCallback(
    (intent) => {
      const action = resolveCanvasNodeKeyboardAction(intent, {
        ...(selectedNodeIdRef.current ? { selectedNodeId: selectedNodeIdRef.current } : {}),
        workflow: historyRef.current.present,
        runs: runsRef.current,
        textGenerationViews,
        imageGenerationViews,
        audioGenerationViews,
      })
      if (!action) return false
      if (action.type === 'open-inspector') {
        openInspectorForNode(action.nodeId)
        return true
      }

      const pendingKey = `${action.type}:${action.nodeId}:${'runId' in action ? action.runId : ''}:${
        'artifactId' in action ? action.artifactId : ''
      }`
      if (pendingKeysRef.current.has(pendingKey)) return true
      pendingKeysRef.current.add(pendingKey)
      void (async () => {
        try {
          if (action.type === 'run-node') {
            const outcome = await nodeRunActions.run(action.nodeId)
            if (!outcome.ok) onActionError(outcome.error.message)
            return
          }
          if (action.type === 'cancel-legacy-run') {
            const outcome = await nodeRunActions.cancel(action.runId)
            if (!outcome.ok) onActionError(outcome.error.message)
            return
          }
          if (action.type === 'select-legacy-output') {
            const outcome = await nodeRunActions.selectOutput({
              nodeId: action.nodeId,
              runId: action.runId,
              ...(action.outputId ? { outputId: action.outputId } : {}),
            })
            if (!outcome.ok) onActionError(outcome.error.message)
            return
          }
          if (action.type === 'cancel-generation-run') {
            await (action.mediaKind === 'audio'
              ? cancelAudioRun(action.runId)
              : action.mediaKind === 'image'
                ? cancelImageRun(action.runId)
                : cancelTextRun(action.runId))
            return
          }
          await (action.mediaKind === 'audio'
            ? pinAudioArtifact(action.nodeId, action.runId, action.artifactId)
            : action.mediaKind === 'image'
              ? pinImageArtifact(action.nodeId, action.runId, action.artifactId)
              : pinTextArtifact(action.nodeId, action.runId, action.artifactId))
        } finally {
          pendingKeysRef.current.delete(pendingKey)
        }
      })()
      return true
    },
    [
      audioGenerationViews,
      cancelAudioRun,
      cancelImageRun,
      cancelTextRun,
      historyRef,
      imageGenerationViews,
      nodeRunActions,
      onActionError,
      openInspectorForNode,
      pinAudioArtifact,
      pinImageArtifact,
      pinTextArtifact,
      runsRef,
      selectedNodeIdRef,
      textGenerationViews,
    ],
  )
}
