import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import { rendererErrorMessage } from '../../../i18n'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  bindPromptAssetMention,
  getPromptMentionCandidates,
  getPromptMentionConsumerCount,
  type PromptMentionCandidate,
} from '../../../workflow/promptMentionModel'
import {
  appendedCanvasEdges,
  type CommitCanvasDocument,
  changedReferenceAssetNodes,
  connectCanvasEdges,
  exactCanvasOperationBatch,
  replaceCanvasNodes,
} from '../application/canvasSemanticOperations'

type UseCanvasPromptMentionActionsOptions = Readonly<{
  commitDocument: CommitCanvasDocument
  currentWorkflowWithAssetStatuses: () => WorkflowDocument
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<'en' | 'zh'>
  onError: (message: string) => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  selectedEdgeIdsRef: RefObject<Set<string>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
}>

export const useCanvasPromptMentionActions = ({
  commitDocument,
  currentWorkflowWithAssetStatuses,
  historyRef,
  languageRef,
  onError,
  persistenceRef,
  selectedEdgeIdsRef,
  setSelectedEdgeIds,
}: UseCanvasPromptMentionActionsOptions) => {
  const mentionCandidatesFor = useCallback(
    (promptNodeId: string) => getPromptMentionCandidates(currentWorkflowWithAssetStatuses(), promptNodeId),
    [currentWorkflowWithAssetStatuses],
  )

  const hasMentionConsumers = useCallback(
    (promptNodeId: string): boolean => getPromptMentionConsumerCount(historyRef.current.present, promptNodeId) > 0,
    [historyRef],
  )

  const selectPromptMention = useCallback(
    (promptNodeId: string, candidate: PromptMentionCandidate, nextSerializedText: string): boolean => {
      if (persistenceRef.current.status === 'conflict') return false
      try {
        const current = currentWorkflowWithAssetStatuses()
        const next = bindPromptAssetMention(current, promptNodeId, candidate, nextSerializedText, languageRef.current)
        const prompt = next.nodes.find((node) => node.id === promptNodeId)
        if (!prompt) throw new Error('Canvas prompt mention did not produce the prompt node.')
        const base = historyRef.current.present
        const replacementAssets = changedReferenceAssetNodes(base, next)
        const addedEdges = appendedCanvasEdges(base, next)
        commitDocument(
          next,
          exactCanvasOperationBatch(base, next, [
            replaceCanvasNodes([prompt, ...replacementAssets]),
            ...(addedEdges.length > 0 ? [connectCanvasEdges(addedEdges)] : []),
          ]),
        )
        const emptySelection = new Set<string>()
        selectedEdgeIdsRef.current = emptySelection
        setSelectedEdgeIds(emptySelection)
        return true
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
        return false
      }
    },
    [
      commitDocument,
      currentWorkflowWithAssetStatuses,
      historyRef,
      languageRef,
      onError,
      persistenceRef,
      selectedEdgeIdsRef,
      setSelectedEdgeIds,
    ],
  )

  return { hasMentionConsumers, mentionCandidatesFor, selectPromptMention }
}
