import type { WorkflowTextGenerationNode } from '@hoodmagic/video-core'

import type { TextGenerationNodeViewDto } from '../../../shared/video'

export const requireTextSelectionRevision = (view: TextGenerationNodeViewDto | undefined): number => {
  const revision = view?.selection?.revision
  if (!Number.isSafeInteger(revision) || revision === undefined || revision < 0) {
    throw new Error('Text generation selection is unavailable.')
  }
  return revision
}

export const isTextGenerationViewStale = (
  node: WorkflowTextGenerationNode,
  currentInput: string,
  view: TextGenerationNodeViewDto | undefined,
): boolean => {
  const selectedRun = view?.selection?.runId
    ? view.runs.find((candidate) => candidate.id === view.selection?.runId)
    : undefined
  if (!selectedRun) return false
  const input = selectedRun.inputSnapshot as Readonly<Record<string, unknown>>
  const configuration = selectedRun.configurationSnapshot as Readonly<Record<string, unknown>>
  return (
    input.prompt !== currentInput ||
    configuration.providerId !== node.data.providerId ||
    configuration.model !== node.data.model ||
    configuration.temperature !== node.data.temperature ||
    configuration.maxTokens !== node.data.maxTokens
  )
}
