import type { WorkflowDocument } from '@hoodmagic/video-core'
import { useCallback, useEffect, useState } from 'react'

import type { AudioPromptMaterialMentionCandidate } from '../../../../../shared/ipc/canvasMaterialMention'
import type { VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import {
  type FlushCanvasWorkflow,
  performCanvasAuthoritativeWorkflowMutation,
} from '../application/canvasAuthoritativeWorkflowMutation'

type AudioMaterialMentionApi = Partial<
  Pick<VideoToolApi, 'chooseCanvasAudioPromptMaterialMention' | 'getAudioPromptMaterialMentionCandidates'>
>

const sourceFor = (candidate: AudioPromptMaterialMentionCandidate) =>
  candidate.bindingId.startsWith('direct:')
    ? { kind: 'direct_source' as const }
    : candidate.bindingId.startsWith('edge:')
      ? { kind: 'connected_edge' as const, edgeId: candidate.bindingId.slice('edge:'.length) }
      : undefined

export const useCanvasAudioPromptMaterialMention = ({
  api,
  enabled,
  flushWorkflow,
  language,
  onAuthoritativeWorkflow,
  onError,
  targetAudioNodeId,
  workflow,
}: Readonly<{
  api: AudioMaterialMentionApi
  enabled: boolean
  flushWorkflow?: FlushCanvasWorkflow
  language: 'zh' | 'en'
  onAuthoritativeWorkflow?: (workflow: WorkflowDocument) => void
  onError: (message: string) => void
  targetAudioNodeId: string
  workflow: WorkflowDocument
}>) => {
  const [candidates, setCandidates] = useState<readonly AudioPromptMaterialMentionCandidate[]>([])
  const loadCandidates = useCallback(async (): Promise<void> => {
    if (!enabled || !api.getAudioPromptMaterialMentionCandidates) {
      setCandidates([])
      return
    }
    try {
      const result = await api.getAudioPromptMaterialMentionCandidates({ workflowId: workflow.id, targetAudioNodeId })
      if (result.workflowId === workflow.id) setCandidates(result.candidates)
    } catch (error) {
      setCandidates([])
      onError(rendererErrorMessage(error, language, 'canvas.operation'))
    }
  }, [api, enabled, language, onError, targetAudioNodeId, workflow.id])
  useEffect(() => {
    void loadCandidates()
  }, [loadCandidates])
  const selectMaterialMention = useCallback(
    async (candidate: AudioPromptMaterialMentionCandidate, serializedPromptWithPlaceholder: string) => {
      const source = sourceFor(candidate)
      const chooseMaterialMention = api.chooseCanvasAudioPromptMaterialMention
      if (!enabled || !source || !chooseMaterialMention) return { ok: false }
      try {
        const result = await performCanvasAuthoritativeWorkflowMutation({
          currentWorkflow: workflow,
          ...(flushWorkflow ? { flushWorkflow } : {}),
          mutate: (base) =>
            chooseMaterialMention({
              commandId: createCanvasRunCommandId(),
              workflowId: base.id,
              expectedWorkflowRevision: base.revision,
              targetAudioNodeId,
              source,
              serializedPromptWithPlaceholder,
            }),
        })
        if (!result.ok) {
          onError(
            rendererErrorMessage(
              Object.assign(new Error(result.code), { code: result.code }),
              language,
              'canvas.operation',
            ),
          )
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
      targetAudioNodeId,
      workflow,
    ],
  )
  return { candidates, selectMaterialMention }
}
