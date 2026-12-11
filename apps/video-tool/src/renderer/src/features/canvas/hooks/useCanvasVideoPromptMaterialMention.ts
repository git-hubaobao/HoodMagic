import type { WorkflowDocument } from '@hoodmagic/video-core'
import { useCallback, useEffect, useState } from 'react'
import type { VideoPromptMaterialMentionCandidate } from '../../../../../shared/ipc/canvasMaterialMention'
import type { VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import {
  type FlushCanvasWorkflow,
  performCanvasAuthoritativeWorkflowMutation,
} from '../application/canvasAuthoritativeWorkflowMutation'

type MaterialMentionApi = Partial<
  Pick<VideoToolApi, 'chooseCanvasVideoPromptMaterialMention' | 'getVideoPromptMaterialMentionCandidates'>
>

type MaterialMentionSelectionResult = Readonly<{
  ok: boolean
  persisted?: boolean
  serializedPrompt?: string
}>

const selectionSourceFor = (candidate: VideoPromptMaterialMentionCandidate) => {
  if (candidate.bindingId?.startsWith('edge:')) {
    return { kind: 'connected_edge' as const, edgeId: candidate.bindingId.slice('edge:'.length) }
  }
  if (candidate.bindingId?.startsWith('direct:')) return { kind: 'direct_source' as const }
  if (candidate.sourceNodeId) return { kind: 'canvas_node' as const, sourceNodeId: candidate.sourceNodeId }
  return undefined
}

export const useCanvasVideoPromptMaterialMention = ({
  api,
  enabled,
  flushWorkflow,
  language,
  onError,
  onAuthoritativeWorkflow,
  targetVideoNodeId,
  workflow,
}: Readonly<{
  api: MaterialMentionApi
  enabled: boolean
  flushWorkflow?: FlushCanvasWorkflow
  language: 'zh' | 'en'
  onError: (message: string) => void
  onAuthoritativeWorkflow?: (workflow: WorkflowDocument) => void
  targetVideoNodeId: string
  workflow: WorkflowDocument
}>) => {
  const [candidates, setCandidates] = useState<readonly VideoPromptMaterialMentionCandidate[]>([])
  const loadCandidates = useCallback(async (): Promise<void> => {
    if (!enabled || !api.getVideoPromptMaterialMentionCandidates) {
      setCandidates([])
      return
    }
    try {
      const result = await api.getVideoPromptMaterialMentionCandidates({
        workflowId: workflow.id,
        targetVideoNodeId,
      })
      if (result.workflowId === workflow.id) setCandidates(result.candidates)
    } catch (error) {
      onError(rendererErrorMessage(error, language, 'canvas.operation'))
      setCandidates([])
    }
  }, [api, enabled, language, onError, targetVideoNodeId, workflow.id])

  useEffect(() => {
    void loadCandidates()
  }, [loadCandidates])

  const selectMaterialMention = useCallback(
    async (
      candidate: VideoPromptMaterialMentionCandidate,
      serializedPromptWithPlaceholder: string,
    ): Promise<MaterialMentionSelectionResult> => {
      const source = selectionSourceFor(candidate)
      const chooseMaterialMention = api.chooseCanvasVideoPromptMaterialMention
      if (!enabled || !source || !chooseMaterialMention) return { ok: false }
      try {
        const result = await performCanvasAuthoritativeWorkflowMutation({
          currentWorkflow: workflow,
          ...(flushWorkflow ? { flushWorkflow } : {}),
          mutate: (base) =>
            chooseMaterialMention({
              commandId: createCanvasRunCommandId(),
              expectedWorkflowRevision: base.revision,
              serializedPromptWithPlaceholder,
              source,
              targetVideoNodeId,
              workflowId: base.id,
            }),
        })
        if (!result.ok) {
          const error = Object.assign(new Error(result.code), { code: result.code })
          onError(rendererErrorMessage(error, language, 'canvas.operation'))
          return { ok: false }
        }
        onAuthoritativeWorkflow?.(result.workflow)
        void loadCandidates()
        return { ok: true, persisted: true, serializedPrompt: result.serializedPrompt }
      } catch (error) {
        onError(rendererErrorMessage(error, language, 'canvas.operation'))
        return { ok: false }
      }
    },
    [
      api,
      enabled,
      flushWorkflow,
      language,
      loadCandidates,
      onAuthoritativeWorkflow,
      onError,
      targetVideoNodeId,
      workflow,
    ],
  )

  return { candidates, loadCandidates, selectMaterialMention }
}
